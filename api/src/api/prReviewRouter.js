const express = require('express');
const { sendData, sendError } = require('../http/respond');
const { describeIssues } = require('../quests/questSchemas');
const { GiteaApiError } = require('../gitea/giteaApi');
const { splitDiff } = require('../gitea/diffParser');
const { prParams, pageQuery, reviewBody, REVIEW_EVENTS } = require('./prSchemas');

// A single file's patch bigger than this is left out of /files (patch: null, patchTooLarge):
// a browser diff viewer chokes on it anyway, and the student can open it in Gitea.
const MAX_PATCH_BYTES = 100 * 1024;
const MAX_REVIEWS = 50;

const filesPage = pageQuery(50, 100);
const commitsPage = pageQuery(30, 50);

// Who is looking at this PR? null = nobody we let in.
function viewerRole(user, pr) {
  if (user.role === 'admin') return 'admin';
  const me = String(user.id);
  if (pr.author_user_id !== null && String(pr.author_user_id) === me) return 'author';
  if ((pr.reviewers ?? []).some((r) => String(r.userId) === me)) return 'reviewer';
  return null;
}

const toCommit = (c) => ({
  sha: c.sha,
  message: c.commit?.message ?? '',
  authorName: c.commit?.author?.name ?? null,
  authoredAt: c.commit?.author?.date ?? c.created ?? null,
  url: c.html_url ?? null,
});

const toInlineComment = (c) => ({
  id: c.id,
  path: c.path,
  line: c.position || null,
  oldLine: c.original_position || null,
  body: c.body,
  authorLogin: c.user?.login ?? null,
  diffHunk: c.diff_hunk ?? null,
  createdAt: c.created_at ?? null,
});

// Mounted at /api/prs, behind requireAuth.
// Every Gitea call is made with `sudo` = the signed-in user's own Gitea login, so Gitea applies
// that user's permissions and puts their name on reviews. The login comes from our users table
// (req.user), never from the request.
function createPrReviewRouter({ missionStore, giteaApi, logger = console }) {
  const router = express.Router();

  // Address → PR → "may you see it?" → Gitea ready? Sends the error itself and returns null.
  async function loadPr(req, res) {
    const params = prParams.safeParse(req.params);
    if (!params.success) {
      sendError(res, 400, 'invalid pull request address');
      return null;
    }
    const { owner, repo, number } = params.data;
    const pr = await missionStore.findPullRequestForReview(`${owner}/${repo}`, number);
    const role = pr ? viewerRole(req.user, pr) : null;
    if (!role) {
      // Same answer for "doesn't exist" and "not yours": a stranger can't probe which PRs exist.
      sendError(res, 404, 'pull request not found');
      return null;
    }
    if (!giteaApi?.isConfigured) {
      sendError(res, 503, 'code review is not configured on the server yet');
      return null;
    }
    if (!req.user.gitea_login) {
      sendError(res, 409, 'your account has no Gitea login yet; sign in with Gitea again');
      return null;
    }
    return { pr, role, owner, repo, number, sudo: req.user.gitea_login };
  }

  // Mission repos are private, and Gitea answers "not found" (404, or null from getOrNull) for a
  // repo you can't see. An ASSIGNED reviewer should always see it: if the grant that runs on
  // assignment failed (Gitea was down), grant read access now and try once more.
  // Only for role 'reviewer', which our DB already verified; authors keep their 'write'
  // (granting 'read' would downgrade them) and admins see everything anyway.
  async function asViewer(found, call) {
    if (found.role !== 'reviewer') return call();
    try {
      const result = await call();
      if (result !== null) return result;
    } catch (err) {
      if (!(err instanceof GiteaApiError && (err.status === 404 || err.status === 403))) throw err;
    }
    await giteaApi.addCollaborator(found.owner, found.repo, found.sudo, 'read');
    logger.warn(`Granted missing read access on ${found.owner}/${found.repo} to reviewer ${found.sudo}`);
    return call();
  }

  function giteaFailure(res, err, what) {
    if (err instanceof GiteaApiError) {
      if (err.status === 404) return sendError(res, 404, 'Gitea has no such pull request any more');
      if (err.status === 401 || err.status === 403) {
        return sendError(res, 403, "Gitea won't let your account see this repository");
      }
      if (err.status === 413) {
        return sendError(res, 422, 'this diff is too large to show here; open the pull request in Gitea');
      }
    }
    logger.error(`${what} failed:`, err.message);
    return sendError(res, 502, "Gitea couldn't be reached; try again");
  }

  // The diff split per file; shared by /files and /diff.
  async function loadFiles(found) {
    const text = await asViewer(found, () =>
      giteaApi.getPullDiff(found.owner, found.repo, found.number, { sudo: found.sudo }),
    );
    return splitDiff(text);
  }

  function paginate(list, { page, limit }) {
    const start = (page - 1) * limit;
    return {
      items: list.slice(start, start + limit),
      page,
      limit,
      total: list.length,
      hasMore: start + limit < list.length,
    };
  }

  // GET /api/prs/:owner/:repo/:number: the PR as Gitea sees it + our review state.
  router.get('/:owner/:repo/:number', async (req, res) => {
    const found = await loadPr(req, res);
    if (!found) return undefined;
    const { pr, role, owner, repo, number, sudo } = found;
    let gitea;
    try {
      gitea = await asViewer(found, () => giteaApi.getPullRequest(owner, repo, number, { sudo }));
    } catch (err) {
      return giteaFailure(res, err, `Loading ${owner}/${repo}#${number}`);
    }
    if (!gitea) return sendError(res, 404, 'Gitea has no such pull request any more');
    const state = gitea.merged ? 'merged' : gitea.state;
    return sendData(res, {
      repoFullName: pr.repo_full_name,
      number: pr.number,
      title: gitea.title ?? pr.title,
      body: gitea.body ?? '',
      state,
      draft: Boolean(gitea.draft),
      url: gitea.html_url ?? pr.html_url,
      authorLogin: gitea.user?.login ?? pr.author_login,
      headRef: gitea.head?.ref ?? null,
      headSha: gitea.head?.sha ?? null,
      baseRef: gitea.base?.ref ?? null,
      additions: gitea.additions ?? null,
      deletions: gitea.deletions ?? null,
      changedFiles: gitea.changed_files ?? null,
      mergeable: gitea.mergeable ?? null,
      createdAt: gitea.created_at ?? null,
      updatedAt: gitea.updated_at ?? null,
      mergedAt: gitea.merged_at ?? null,
      questSlug: pr.quest_slug ?? null,
      questTitle: pr.quest_title ?? null,
      reviewStatus: pr.review_status,
      reviewers: (pr.reviewers ?? []).map((r) => ({ login: r.login, status: r.status })),
      aiComment: pr.ai_comment ?? null,
      viewerRole: role,
      // What the page may offer. The POST route enforces the same rules.
      canReview: state === 'open',
      canApprove: state === 'open' && role !== 'author',
    });
  });

  // GET /api/prs/:owner/:repo/:number/commits?page=&limit=
  router.get('/:owner/:repo/:number/commits', async (req, res) => {
    const query = commitsPage.safeParse(req.query);
    if (!query.success) return sendError(res, 400, describeIssues(query.error));
    const found = await loadPr(req, res);
    if (!found) return undefined;
    const { owner, repo, number, sudo } = found;
    try {
      const commits = await asViewer(found, () =>
        giteaApi.listPullCommits(owner, repo, number, { sudo, ...query.data }),
      );
      const list = Array.isArray(commits) ? commits : [];
      return sendData(res, {
        commits: list.map(toCommit),
        page: query.data.page,
        limit: query.data.limit,
        hasMore: list.length === query.data.limit,
      });
    } catch (err) {
      return giteaFailure(res, err, `Commits of ${owner}/${repo}#${number}`);
    }
  });

  // GET /api/prs/:owner/:repo/:number/files?page=&limit=: changed files, each with its patch.
  router.get('/:owner/:repo/:number/files', async (req, res) => {
    const query = filesPage.safeParse(req.query);
    if (!query.success) return sendError(res, 400, describeIssues(query.error));
    const found = await loadPr(req, res);
    if (!found) return undefined;
    let files;
    try {
      files = await loadFiles(found);
    } catch (err) {
      return giteaFailure(res, err, `Diff of ${found.owner}/${found.repo}#${found.number}`);
    }
    const page = paginate(files, query.data);
    return sendData(res, {
      files: page.items.map((f) => {
        const tooLarge = Buffer.byteLength(f.patch, 'utf8') > MAX_PATCH_BYTES;
        return {
          path: f.path,
          oldPath: f.oldPath,
          status: f.status,
          binary: f.binary,
          additions: f.additions,
          deletions: f.deletions,
          patch: tooLarge ? null : f.patch,
          patchTooLarge: tooLarge,
        };
      }),
      page: page.page,
      limit: page.limit,
      totalFiles: page.total,
      hasMore: page.hasMore,
    });
  });

  // GET /api/prs/:owner/:repo/:number/diff?page=&limit=: the raw unified diff for one page of
  // files (diff2html can render it as-is). The whole diff is capped at 2 MB (422 if bigger).
  router.get('/:owner/:repo/:number/diff', async (req, res) => {
    const query = filesPage.safeParse(req.query);
    if (!query.success) return sendError(res, 400, describeIssues(query.error));
    const found = await loadPr(req, res);
    if (!found) return undefined;
    let files;
    try {
      files = await loadFiles(found);
    } catch (err) {
      return giteaFailure(res, err, `Diff of ${found.owner}/${found.repo}#${found.number}`);
    }
    const page = paginate(files, query.data);
    return sendData(res, {
      diff: page.items.map((f) => `${f.patch}\n`).join(''),
      page: page.page,
      limit: page.limit,
      totalFiles: page.total,
      hasMore: page.hasMore,
    });
  });

  // GET /api/prs/:owner/:repo/:number/reviews: every review with its inline comments.
  router.get('/:owner/:repo/:number/reviews', async (req, res) => {
    const found = await loadPr(req, res);
    if (!found) return undefined;
    const { owner, repo, number, sudo } = found;
    try {
      const reviews =
        (await asViewer(found, () =>
          giteaApi.listPullReviews(owner, repo, number, { sudo, limit: MAX_REVIEWS }),
        )) ?? [];
      // Inline comments live under each review: fetch them in parallel, only where there are some.
      const withComments = await Promise.all(
        reviews.map(async (r) => ({
          review: r,
          comments:
            r.comments_count > 0
              ? ((await giteaApi.listReviewComments(owner, repo, number, r.id, { sudo })) ?? [])
              : [],
        })),
      );
      return sendData(
        res,
        withComments.map(({ review: r, comments }) => ({
          id: r.id,
          reviewerLogin: r.user?.login ?? null,
          state: r.state,
          body: r.body ?? '',
          commitId: r.commit_id ?? null,
          stale: Boolean(r.stale),
          submittedAt: r.submitted_at ?? null,
          comments: comments.map(toInlineComment),
        })),
      );
    } catch (err) {
      return giteaFailure(res, err, `Reviews of ${owner}/${repo}#${number}`);
    }
  });

  // POST /api/prs/:owner/:repo/:number/reviews { event, body, comments: [{ path, line, body }] }
  // Submitted to Gitea AS the signed-in user. Gitea then sends the review webhook, and the
  // existing webhook handler records it and completes the reviewer's assignment.
  router.post('/:owner/:repo/:number/reviews', async (req, res) => {
    const body = reviewBody.safeParse(req.body ?? {});
    if (!body.success) return sendError(res, 400, describeIssues(body.error));
    const found = await loadPr(req, res);
    if (!found) return undefined;
    const { pr, role, owner, repo, number, sudo } = found;
    if (pr.state !== 'open') return sendError(res, 409, `this pull request is already ${pr.state}`);
    if (role === 'author' && body.data.event !== 'COMMENT') {
      return sendError(
        res,
        403,
        "you can't approve or request changes on your own mission; reply with a comment",
      );
    }
    try {
      const review = await asViewer(found, () =>
        giteaApi.createPullReview(
          owner,
          repo,
          number,
          { event: REVIEW_EVENTS[body.data.event], body: body.data.body, comments: body.data.comments },
          { sudo },
        ),
      );
      return sendData(
        res,
        { id: review?.id ?? null, state: review?.state ?? null, submittedAt: review?.submitted_at ?? null },
        201,
      );
    } catch (err) {
      if (err instanceof GiteaApiError && (err.status === 400 || err.status === 422)) {
        logger.warn(`Gitea rejected a review on ${owner}/${repo}#${number}:`, err.message);
        return sendError(res, 422, 'Gitea rejected the review; check the file paths and line numbers');
      }
      // We stopped waiting, but Gitea may still have saved it (seen live: a 10s timeout, review
      // there afterwards). "Failed, try again" would make people post it twice, so say "unconfirmed".
      if (err instanceof GiteaApiError && err.timedOut) {
        logger.warn(`Review on ${owner}/${repo}#${number} unconfirmed:`, err.message);
        return sendError(
          res,
          504,
          'Gitea took too long to confirm. Your review may still have been saved: check the reviews before sending it again',
        );
      }
      return giteaFailure(res, err, `Review on ${owner}/${repo}#${number}`);
    }
  });

  return router;
}

module.exports = { createPrReviewRouter, MAX_PATCH_BYTES };
