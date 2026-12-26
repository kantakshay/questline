// Small client for the Gitea REST API (https://<gitea>/api/swagger).
// Injected into the app (like the stores), so tests use a fake and never call a real Gitea.
//
// Every call has a timeout: a slow or hung Gitea must not hold a student's request open
// forever. Errors become GiteaApiError with the HTTP status, so callers can tell
// "repo already exists" (409) from "Gitea is down" (network error / 5xx).

const DEFAULT_TIMEOUT_MS = 10_000;
// A PR diff is downloaded into memory to be split per file. 2 MB is far bigger than any real
// mission PR, but small enough that a huge (or malicious) diff can't eat the server's memory.
const MAX_DIFF_BYTES = 2 * 1024 * 1024;

// Writes that create something (a review) wait longer than reads: Gitea has been seen taking
// more than 10s for the first review on a new PR (and it saved it anyway).
const WRITE_TIMEOUT_MS = 30_000;

class GiteaApiError extends Error {
  constructor(status, message, { timedOut = false } = {}) {
    super(message);
    this.name = 'GiteaApiError';
    this.status = status; // 0 = no HTTP answer at all (network error or timeout); 413 = answer too big
    // We stopped waiting, so the outcome is UNKNOWN: Gitea may have done the work anyway.
    // Callers must not report a timed-out write as "failed" (the user would send it again).
    this.timedOut = timedOut;
  }
}

const seg = (value) => encodeURIComponent(String(value));

// Read a response body but stop (and drop the connection) as soon as it passes maxBytes,
// instead of `await res.text()`, which would buffer however much Gitea sends.
async function readCapped(res, maxBytes, label) {
  const tooLarge = () => new GiteaApiError(413, `${label} is larger than ${maxBytes} bytes`);
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) {
    await res.body?.cancel();
    throw tooLarge();
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function createGiteaApi({ baseUrl, token, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const isConfigured = Boolean(baseUrl && token);

  // `sudo`: act as that Gitea user. The admin token + `Sudo: <login>` makes Gitea treat the
  // call exactly as if that user made it: their permissions, and their name on what's created
  // (e.g. a review). The login must come from OUR database (the signed-in user), never from
  // the client, or anyone could act as anyone.
  // `text: true`: the answer is plain text (a .diff), read with a byte cap instead of JSON.
  async function request(
    method,
    path,
    body,
    { timeout = timeoutMs, sudo, text: asText = false, maxBytes = MAX_DIFF_BYTES } = {},
  ) {
    if (!isConfigured) throw new GiteaApiError(0, 'Gitea API token is not configured (GITEA_ADMIN_TOKEN)');
    if (sudo !== undefined && (typeof sudo !== 'string' || !sudo)) {
      throw new GiteaApiError(0, 'sudo needs a Gitea login');
    }
    let res;
    try {
      res = await fetchImpl(`${baseUrl}/api/v1${path}`, {
        method,
        headers: {
          Authorization: `token ${token}`,
          Accept: asText ? 'text/plain' : 'application/json',
          ...(sudo ? { Sudo: sudo } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      const timedOut = err.name === 'TimeoutError';
      const reason = timedOut ? `timed out after ${timeout}ms` : err.message;
      throw new GiteaApiError(0, `Gitea ${method} ${path} failed: ${reason}`, { timedOut });
    }
    if (asText && res.ok) {
      try {
        return await readCapped(res, maxBytes, `Gitea ${method} ${path}`);
      } catch (err) {
        if (err instanceof GiteaApiError) throw err;
        const timedOut = err.name === 'TimeoutError';
        const reason = timedOut ? `timed out after ${timeout}ms` : err.message;
        throw new GiteaApiError(0, `Gitea ${method} ${path} failed while reading: ${reason}`, { timedOut });
      }
    }
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null; // not JSON (e.g. an HTML error page from a proxy)
    }
    if (!res.ok) {
      throw new GiteaApiError(
        res.status,
        `Gitea ${method} ${path} answered ${res.status}: ${data?.message ?? text.slice(0, 200)}`,
      );
    }
    return data;
  }

  // 404 → null instead of an error ("does it exist?" questions).
  async function getOrNull(path, options) {
    try {
      return await request('GET', path, undefined, options);
    } catch (err) {
      if (err.status === 404) return null;
      throw err;
    }
  }

  return {
    isConfigured,

    getRepo: (owner, name) => getOrNull(`/repos/${seg(owner)}/${seg(name)}`),
    getOrg: (name) => getOrNull(`/orgs/${seg(name)}`),
    createOrg: (name, description) =>
      request('POST', '/orgs', { username: name, description, visibility: 'public' }),

    // Copy a template repo into a new repo (Gitea's "Use this template").
    // Mission repos are PRIVATE: only the student (write), their assigned reviewers (read) and
    // site admins can see them. Students aren't members of the missions org, so the org gives
    // them nothing; access is per repo, per person.
    generateFromTemplate: ({ templateOwner, templateName, owner, name, description }) =>
      request('POST', `/repos/${seg(templateOwner)}/${seg(templateName)}/generate`, {
        owner,
        name,
        description,
        private: true,
        git_content: true,
      }),

    createOrgRepo: (org, { name, description, template = false }) =>
      request('POST', `/orgs/${seg(org)}/repos`, {
        name,
        description,
        private: false,
        auto_init: true,
        default_branch: 'main',
        template,
      }),
    editRepo: (owner, name, fields) => request('PATCH', `/repos/${seg(owner)}/${seg(name)}`, fields),
    deleteRepo: (owner, name) => request('DELETE', `/repos/${seg(owner)}/${seg(name)}`),

    // Create (POST) or, given the current blob sha, replace (PUT) a file on the default branch.
    putFile: (owner, name, filePath, { content, message, sha }) =>
      request(
        sha ? 'PUT' : 'POST',
        `/repos/${seg(owner)}/${seg(name)}/contents/${filePath.split('/').map(seg).join('/')}`,
        {
          content: Buffer.from(content, 'utf8').toString('base64'),
          message,
          ...(sha ? { sha } : {}),
        },
      ),
    getFile: (owner, name, filePath) =>
      getOrNull(`/repos/${seg(owner)}/${seg(name)}/contents/${filePath.split('/').map(seg).join('/')}`),

    // PUT = "make it so": adding someone who is already a collaborator just sets the permission.
    // Careful: that also means granting 'read' to a 'write' collaborator DOWNGRADES them.
    addCollaborator: (owner, name, username, permission = 'write') =>
      request('PUT', `/repos/${seg(owner)}/${seg(name)}/collaborators/${seg(username)}`, { permission }),

    // Students push branches and open PRs; only the admin may merge into main.
    protectMainBranch: (owner, name, mergerLogin) =>
      request('POST', `/repos/${seg(owner)}/${seg(name)}/branch_protections`, {
        rule_name: 'main',
        enable_push: false,
        enable_merge_whitelist: true,
        merge_whitelist_usernames: [mergerLogin],
      }),

    listOrgHooks: (org) => request('GET', `/orgs/${seg(org)}/hooks`),
    createOrgHook: (org, { url, secret, events }) =>
      request('POST', `/orgs/${seg(org)}/hooks`, {
        type: 'gitea',
        active: true,
        events,
        config: { url, content_type: 'json', secret },
      }),

    // A normal comment on a PR (PRs are issues in Gitea's API).
    commentOnPullRequest: (owner, name, number, body) =>
      request('POST', `/repos/${seg(owner)}/${seg(name)}/issues/${seg(number)}/comments`, { body }),

    getPullRequest: (owner, name, number, { sudo } = {}) =>
      getOrNull(`/repos/${seg(owner)}/${seg(name)}/pulls/${seg(number)}`, { sudo }),

    // ---- PR review (all called with `sudo` = the signed-in student) ----------------------

    listPullCommits: (owner, name, number, { sudo, page = 1, limit = 30 } = {}) =>
      request(
        'GET',
        `/repos/${seg(owner)}/${seg(name)}/pulls/${seg(number)}/commits?page=${seg(page)}&limit=${seg(limit)}&verification=false&files=false`,
        undefined,
        { sudo },
      ),

    // The whole PR as one unified diff (text), capped at maxBytes (413 if larger).
    getPullDiff: (owner, name, number, { sudo, maxBytes = MAX_DIFF_BYTES } = {}) =>
      request('GET', `/repos/${seg(owner)}/${seg(name)}/pulls/${seg(number)}.diff`, undefined, {
        sudo,
        text: true,
        maxBytes,
      }),

    listPullReviews: (owner, name, number, { sudo, limit = 50 } = {}) =>
      request(
        'GET',
        `/repos/${seg(owner)}/${seg(name)}/pulls/${seg(number)}/reviews?page=1&limit=${seg(limit)}`,
        undefined,
        { sudo },
      ),

    listReviewComments: (owner, name, number, reviewId, { sudo } = {}) =>
      request(
        'GET',
        `/repos/${seg(owner)}/${seg(name)}/pulls/${seg(number)}/reviews/${seg(reviewId)}/comments`,
        undefined,
        { sudo },
      ),

    // event: APPROVED | REQUEST_CHANGES | COMMENT (Gitea's names). An inline comment sits on a
    // line of the NEW file (new_position) or, for removed code, of the OLD file (old_position);
    // 0 means "not this side". Gitea groups comments on the same spot into one conversation,
    // which is how a reply joins a thread. Longer write timeout; a timeout is "unknown", not "failed".
    createPullReview: (owner, name, number, { event, body, comments = [] }, { sudo } = {}) =>
      request(
        'POST',
        `/repos/${seg(owner)}/${seg(name)}/pulls/${seg(number)}/reviews`,
        {
          event,
          body,
          comments: comments.map((c) => ({
            path: c.path,
            body: c.body,
            new_position: c.line ?? 0,
            old_position: c.oldLine ?? 0,
          })),
        },
        { sudo, timeout: Math.max(timeoutMs, WRITE_TIMEOUT_MS) },
      ),

    // Merging rewrites the base branch and runs git hooks: it can take a while, so it gets a
    // longer timeout. Even so, a timeout means "unknown outcome", not "failed": callers
    // re-read the PR to find out what really happened.
    mergePullRequest: (owner, name, number) =>
      request(
        'POST',
        `/repos/${seg(owner)}/${seg(name)}/pulls/${seg(number)}/merge`,
        { Do: 'merge', delete_branch_after_merge: false },
        { timeout: Math.max(timeoutMs, 60_000) },
      ),
  };
}

module.exports = { createGiteaApi, GiteaApiError, DEFAULT_TIMEOUT_MS, WRITE_TIMEOUT_MS, MAX_DIFF_BYTES };
