const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { hashToken } = require('../src/auth/tokens');
const { GiteaApiError } = require('../src/gitea/giteaApi');

const FRONTEND = 'http://localhost:5173';
const silentLogger = { error() {}, warn() {}, log() {} };
const REPO = 'questline-missions/agent-dossier-ravi';
const PR = `/api/prs/${REPO}/1`;

// Cookie value → user. ids are numbers here, BIGINT strings from pg: the router compares both.
const USERS = {
  admin: { id: 5, role: 'admin', experience_level: 'senior', gitea_login: 'kant_akshay' },
  author: { id: 7, role: 'student', experience_level: 'junior', gitea_login: 'ravi' },
  reviewer: { id: 8, role: 'student', experience_level: 'junior', gitea_login: 'priya' },
  dismissed: { id: 10, role: 'student', experience_level: 'junior', gitea_login: 'old' },
  stranger: { id: 9, role: 'student', experience_level: 'senior', gitea_login: 'arjun' },
  nologin: { id: 8, role: 'student', experience_level: 'junior', gitea_login: null },
};

const DIFF = [
  'diff --git a/src/a.js b/src/a.js',
  '--- a/src/a.js',
  '+++ b/src/a.js',
  '@@ -1 +1 @@',
  '-old',
  '+new',
  'diff --git a/src/b.js b/src/b.js',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/b.js',
  '@@ -0,0 +1 @@',
  '+hello',
  'diff --git a/big.js b/big.js',
  '--- a/big.js',
  '+++ b/big.js',
  '@@ -1 +1 @@',
  `+${'x'.repeat(110 * 1024)}`,
  '',
].join('\n');

function setup({ prState = 'open', gitea: giteaOpts = {} } = {}) {
  const calls = [];
  const record = (name, sudo, extra) => calls.push({ name, sudo, ...extra });
  const fail = (name) => giteaOpts.fail?.[name];
  // Private repo: logins Gitea doesn't let see it yet (it answers "not found", like real Gitea).
  const hidden = new Set(giteaOpts.hiddenFrom ?? []);
  const grants = [];
  const notFoundIfHidden = (sudo) => {
    if (hidden.has(sudo)) throw new GiteaApiError(404, 'not found');
  };
  const gitea = {
    isConfigured: giteaOpts.configured ?? true,
    grants,
    async addCollaborator(owner, repo, login, permission) {
      grants.push({ owner, repo, login, permission });
      if (fail('addCollaborator')) throw fail('addCollaborator');
      hidden.delete(login);
    },
    async getPullRequest(owner, repo, number, { sudo } = {}) {
      record('getPullRequest', sudo);
      if (fail('getPullRequest')) throw fail('getPullRequest');
      if (giteaOpts.gone || hidden.has(sudo)) return null; // getOrNull: 404 → null
      return {
        number,
        title: 'Dossier',
        body: 'My mission',
        state: 'open',
        merged: false,
        user: { login: 'ravi' },
        head: { ref: 'mission', sha: 'abc' },
        base: { ref: 'main' },
        additions: 3,
        deletions: 1,
        changed_files: 3,
        mergeable: true,
        html_url: 'http://gitea.test/pr/1',
      };
    },
    async listPullCommits(owner, repo, number, { sudo, page, limit }) {
      record('listPullCommits', sudo, { page, limit });
      return [
        {
          sha: 'abc',
          html_url: 'http://gitea.test/c/abc',
          commit: { message: 'feat: dossier', author: { name: 'Ravi', date: '2026-12-24' } },
        },
      ];
    },
    async getPullDiff(owner, repo, number, { sudo }) {
      record('getPullDiff', sudo);
      notFoundIfHidden(sudo);
      if (fail('getPullDiff')) throw fail('getPullDiff');
      return DIFF;
    },
    async listPullReviews(owner, repo, number, { sudo }) {
      record('listPullReviews', sudo);
      return [
        { id: 3, user: { login: 'priya' }, state: 'REQUEST_CHANGES', body: 'Fix it', comments_count: 1 },
        { id: 4, user: { login: 'kant_akshay' }, state: 'COMMENT', body: 'ok', comments_count: 0 },
      ];
    },
    async listReviewComments(owner, repo, number, reviewId, { sudo }) {
      record('listReviewComments', sudo, { reviewId });
      return [{ id: 11, path: 'src/a.js', position: 1, body: 'why?', user: { login: 'priya' } }];
    },
    async createPullReview(owner, repo, number, review, { sudo }) {
      record('createPullReview', sudo, { review });
      notFoundIfHidden(sudo);
      if (fail('createPullReview')) throw fail('createPullReview');
      return { id: 99, state: review.event, submitted_at: '2026-12-24T10:00:00Z' };
    },
  };
  const missionStore = {
    async findPullRequestForReview(fullName, number) {
      if (fullName.toLowerCase() !== REPO || number !== 1) return null;
      return {
        id: 1,
        repo_full_name: REPO,
        number: 1,
        title: 'Dossier',
        html_url: 'http://gitea.test/pr/1',
        state: prState,
        review_status: 'in_review',
        author_user_id: '7',
        author_login: 'ravi',
        quest_slug: 'agent-dossier',
        quest_title: 'Agent Dossier',
        reviewers: [{ userId: '8', login: 'priya', status: 'assigned' }],
        ai_comment: { body: 'AI review: pending', model: 'stub', createdAt: '2026-12-24' },
      };
    },
  };
  return { gitea, missionStore, calls };
}

async function withServer(opts, fn) {
  const world = setup(opts);
  const app = createApp({
    config: { giteaWebhookSecret: 'x', frontendUrl: FRONTEND, giteaAdminLogin: 'kant_akshay' },
    withTransaction: (fn2) => fn2({}),
    makeStore: () => ({}),
    userStore: {
      async findSessionUser(idHash) {
        const name = Object.keys(USERS).find((k) => hashToken(k) === idHash);
        return name ? { ...USERS[name], username: name } : null;
      },
    },
    questStore: {},
    missionStore: world.missionStore,
    giteaApi: world.gitea,
    giteaOAuth: { isConfigured: false },
    logger: silentLogger,
  });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, { as = 'reviewer', body } = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: FRONTEND,
        ...(as ? { Cookie: `ql_session=${as}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  try {
    await fn({ call, ...world });
  } finally {
    server.close();
  }
}

const ALL_GETS = ['', '/commits', '/files', '/diff', '/reviews'];

// ---- who may look ------------------------------------------------------------

test('author, assigned reviewer and admin can open every view; Gitea is called AS them', async () => {
  await withServer({}, async ({ call, calls }) => {
    for (const [as, login] of [
      ['author', 'ravi'],
      ['reviewer', 'priya'],
      ['admin', 'kant_akshay'],
    ]) {
      calls.length = 0;
      for (const suffix of ALL_GETS) {
        assert.equal((await call('GET', `${PR}${suffix}`, { as })).status, 200, `${as} ${suffix}`);
      }
      assert.ok(calls.length > 0);
      assert.ok(
        calls.every((c) => c.sudo === login),
        `every Gitea call is sudo ${login}`,
      );
    }
  });
});

test('a stranger, a dismissed reviewer and an unknown PR all get the same 404; Gitea untouched', async () => {
  await withServer({}, async ({ call, calls }) => {
    for (const suffix of ALL_GETS) {
      for (const as of ['stranger', 'dismissed']) {
        const res = await call('GET', `${PR}${suffix}`, { as });
        assert.equal(res.status, 404, `${as} ${suffix}`);
        assert.equal((await res.json()).error, 'pull request not found');
      }
      const unknown = await call('GET', `/api/prs/${REPO}/2${suffix}`, { as: 'admin' });
      assert.equal((await unknown.json()).error, 'pull request not found');
    }
    const post = await call('POST', `${PR}/reviews`, { as: 'stranger', body: { event: 'APPROVE' } });
    assert.equal(post.status, 404);
    assert.equal(calls.length, 0);
  });
});

test('signed out → 401; malformed address → 400', async () => {
  await withServer({}, async ({ call, calls }) => {
    assert.equal((await call('GET', PR, { as: null })).status, 401);
    assert.equal((await call('POST', `${PR}/reviews`, { as: null, body: { event: 'APPROVE' } })).status, 401);
    for (const path of [`/api/prs/${REPO}/0`, `/api/prs/${REPO}/abc/files`, '/api/prs/.git/x/1/diff']) {
      assert.equal((await call('GET', path)).status, 400, path);
    }
    assert.equal(calls.length, 0);
  });
});

test('Gitea not configured → 503; user without a Gitea login → 409', async () => {
  await withServer({ gitea: { configured: false } }, async ({ call }) => {
    assert.equal((await call('GET', PR)).status, 503);
  });
  await withServer({}, async ({ call, calls }) => {
    assert.equal((await call('GET', PR, { as: 'nologin' })).status, 409);
    assert.equal(calls.length, 0, 'never call Gitea with an empty sudo');
  });
});

// ---- private repos: missing reviewer access is repaired on demand -------------

test('an assigned reviewer whose grant was missed gets read access on first visit, then sees the PR', async () => {
  await withServer({ gitea: { hiddenFrom: ['priya'] } }, async ({ call, gitea }) => {
    const res = await call('GET', PR, { as: 'reviewer' });
    assert.equal(res.status, 200);
    assert.deepEqual(gitea.grants, [
      { owner: 'questline-missions', repo: 'agent-dossier-ravi', login: 'priya', permission: 'read' },
    ]);
    // Already fixed: the next views don't grant again.
    assert.equal((await call('GET', `${PR}/files`, { as: 'reviewer' })).status, 200);
    assert.equal(gitea.grants.length, 1);
  });
});

test('the repair also covers the diff and submitting a review', async () => {
  await withServer({ gitea: { hiddenFrom: ['priya'] } }, async ({ call, gitea }) => {
    assert.equal((await call('GET', `${PR}/diff`, { as: 'reviewer' })).status, 200);
    assert.equal(gitea.grants.length, 1);
  });
  await withServer({ gitea: { hiddenFrom: ['priya'] } }, async ({ call, gitea }) => {
    const res = await call('POST', `${PR}/reviews`, { as: 'reviewer', body: { event: 'APPROVE' } });
    assert.equal(res.status, 201);
    assert.equal(gitea.grants.length, 1);
  });
});

test('authors and admins are never auto-granted (no downgrade of write to read)', async () => {
  await withServer({ gitea: { hiddenFrom: ['ravi', 'kant_akshay'] } }, async ({ call, gitea }) => {
    assert.equal((await call('GET', PR, { as: 'author' })).status, 404);
    assert.equal((await call('GET', `${PR}/diff`, { as: 'admin' })).status, 404);
    assert.deepEqual(gitea.grants, []);
  });
});

test('strangers never reach the repair (404 before any Gitea call)', async () => {
  await withServer({ gitea: { hiddenFrom: ['arjun'] } }, async ({ call, gitea, calls }) => {
    assert.equal((await call('GET', PR, { as: 'stranger' })).status, 404);
    assert.deepEqual(gitea.grants, []);
    assert.equal(calls.length, 0);
  });
});

test('if the repair itself fails (Gitea down), the reviewer gets 502, not a crash', async () => {
  await withServer(
    { gitea: { hiddenFrom: ['priya'], fail: { addCollaborator: new GiteaApiError(0, 'timed out') } } },
    async ({ call }) => {
      assert.equal((await call('GET', PR, { as: 'reviewer' })).status, 502);
    },
  );
});

// ---- the views ---------------------------------------------------------------

test('GET PR: Gitea details + our reviewers and AI comment, no internal ids', async () => {
  await withServer({}, async ({ call }) => {
    const { data } = await (await call('GET', PR, { as: 'author' })).json();
    assert.equal(data.title, 'Dossier');
    assert.equal(data.state, 'open');
    assert.equal(data.headSha, 'abc');
    assert.deepEqual(data.reviewers, [{ login: 'priya', status: 'assigned' }]);
    assert.equal(data.aiComment.body, 'AI review: pending');
    assert.equal(data.viewerRole, 'author');
    assert.equal(data.canApprove, false, 'authors cannot approve their own mission');
    assert.equal('id' in data, false);
    assert.equal(JSON.stringify(data).includes('userId'), false, 'reviewer user ids stay internal');
  });
});

test('GET PR: deleted in Gitea → 404; Gitea down → 502', async () => {
  await withServer({ gitea: { gone: true } }, async ({ call }) => {
    assert.equal((await call('GET', PR)).status, 404);
  });
  await withServer(
    { gitea: { fail: { getPullRequest: new GiteaApiError(0, 'timed out') } } },
    async ({ call }) => {
      assert.equal((await call('GET', PR)).status, 502);
    },
  );
});

test('commits: mapped, paginated with a capped limit', async () => {
  await withServer({}, async ({ call, calls }) => {
    const { data } = await (await call('GET', `${PR}/commits?page=2&limit=10`)).json();
    assert.deepEqual(data.commits[0], {
      sha: 'abc',
      message: 'feat: dossier',
      authorName: 'Ravi',
      authoredAt: '2026-12-24',
      url: 'http://gitea.test/c/abc',
    });
    assert.deepEqual([calls[0].page, calls[0].limit], [2, 10]);
    assert.equal((await call('GET', `${PR}/commits?limit=500`)).status, 400);
    assert.equal((await call('GET', `${PR}/commits?page=-1`)).status, 400);
  });
});

test('files: one entry per file with its patch; an oversized patch is left out', async () => {
  await withServer({}, async ({ call }) => {
    const { data } = await (await call('GET', `${PR}/files`)).json();
    assert.equal(data.totalFiles, 3);
    assert.equal(data.hasMore, false);
    assert.deepEqual(
      data.files.map((f) => [f.path, f.status, f.additions, f.deletions, f.patchTooLarge]),
      [
        ['src/a.js', 'modified', 1, 1, false],
        ['src/b.js', 'added', 1, 0, false],
        ['big.js', 'modified', 1, 0, true],
      ],
    );
    assert.match(data.files[0].patch, /^diff --git a\/src\/a\.js/);
    assert.equal(data.files[2].patch, null);
  });
});

test('files/diff: pagination by file, and limit above 100 is refused', async () => {
  await withServer({}, async ({ call }) => {
    const p1 = (await (await call('GET', `${PR}/files?limit=2`)).json()).data;
    assert.deepEqual(
      p1.files.map((f) => f.path),
      ['src/a.js', 'src/b.js'],
    );
    assert.equal(p1.hasMore, true);
    const p2 = (await (await call('GET', `${PR}/diff?page=2&limit=2`)).json()).data;
    assert.match(p2.diff, /^diff --git a\/big\.js/);
    assert.equal(p2.hasMore, false);
    const d1 = (await (await call('GET', `${PR}/diff?limit=1`)).json()).data;
    assert.ok(d1.diff.includes('src/a.js') && !d1.diff.includes('src/b.js'));
    assert.equal((await call('GET', `${PR}/files?limit=101`)).status, 400);
  });
});

test('diff bigger than the cap → 422 pointing to Gitea; Gitea down → 502', async () => {
  await withServer(
    { gitea: { fail: { getPullDiff: new GiteaApiError(413, 'too big') } } },
    async ({ call }) => {
      for (const suffix of ['/files', '/diff']) {
        const res = await call('GET', `${PR}${suffix}`);
        assert.equal(res.status, 422);
        assert.match((await res.json()).error, /too large/);
      }
    },
  );
  await withServer({ gitea: { fail: { getPullDiff: new GiteaApiError(500, 'boom') } } }, async ({ call }) => {
    assert.equal((await call('GET', `${PR}/diff`)).status, 502);
  });
});

test('reviews: each review with its inline comments, fetched only where there are any', async () => {
  await withServer({}, async ({ call, calls }) => {
    const { data } = await (await call('GET', `${PR}/reviews`)).json();
    assert.equal(data.length, 2);
    assert.equal(data[0].reviewerLogin, 'priya');
    assert.deepEqual(data[0].comments[0].path, 'src/a.js');
    assert.equal(data[0].comments[0].line, 1);
    assert.deepEqual(data[1].comments, []);
    assert.deepEqual(
      calls.filter((c) => c.name === 'listReviewComments').map((c) => c.reviewId),
      [3],
    );
  });
});

// ---- submitting a review -----------------------------------------------------

test('POST review: reviewer approves; APPROVE becomes Gitea APPROVED, sent AS the reviewer', async () => {
  await withServer({}, async ({ call, calls }) => {
    const res = await call('POST', `${PR}/reviews`, {
      body: {
        event: 'APPROVE',
        body: 'Mission accomplished',
        comments: [{ path: 'src/a.js', line: 1, body: 'nice' }],
      },
    });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).data.id, 99);
    const sent = calls.find((c) => c.name === 'createPullReview');
    assert.equal(sent.sudo, 'priya');
    assert.equal(sent.review.event, 'APPROVED');
    assert.deepEqual(sent.review.comments, [{ path: 'src/a.js', line: 1, body: 'nice' }]);
  });
});

test('POST review: replies in a thread on removed code use oldLine; the author can reply too', async () => {
  await withServer({}, async ({ call, calls }) => {
    for (const as of ['reviewer', 'author']) {
      const res = await call('POST', `${PR}/reviews`, {
        as,
        body: { event: 'COMMENT', comments: [{ path: 'src/a.js', oldLine: 1, body: 'About this removal…' }] },
      });
      assert.equal(res.status, 201, as);
    }
    assert.deepEqual(
      calls.map((c) => [c.sudo, c.review.comments]),
      [
        ['priya', [{ path: 'src/a.js', oldLine: 1, body: 'About this removal…' }]],
        ['ravi', [{ path: 'src/a.js', oldLine: 1, body: 'About this removal…' }]],
      ],
    );
  });
});

test('POST review: request changes and inline-only comments are accepted', async () => {
  await withServer({}, async ({ call, calls }) => {
    assert.equal(
      (
        await call('POST', `${PR}/reviews`, {
          body: { event: 'REQUEST_CHANGES', body: 'Handle the empty case' },
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await call('POST', `${PR}/reviews`, {
          body: { event: 'COMMENT', comments: [{ path: 'src/b.js', line: 1, body: 'typo' }] },
        })
      ).status,
      201,
    );
    assert.deepEqual(
      calls.map((c) => c.review.event),
      ['REQUEST_CHANGES', 'COMMENT'],
    );
  });
});

test('POST review: the author may comment but not approve or request changes (403)', async () => {
  await withServer({}, async ({ call, calls }) => {
    for (const event of ['APPROVE', 'REQUEST_CHANGES']) {
      const res = await call('POST', `${PR}/reviews`, { as: 'author', body: { event, body: 'lgtm' } });
      assert.equal(res.status, 403, event);
    }
    assert.equal(calls.length, 0);
    const reply = await call('POST', `${PR}/reviews`, {
      as: 'author',
      body: { event: 'COMMENT', body: 'Fixed!' },
    });
    assert.equal(reply.status, 201);
    assert.equal(calls[0].sudo, 'ravi');
  });
});

test('POST review: invalid bodies are 400 and never reach Gitea', async () => {
  const tooMany = Array.from({ length: 51 }, () => ({ path: 'a.js', line: 1, body: 'x' }));
  await withServer({}, async ({ call, calls }) => {
    for (const body of [
      {},
      { event: 'MERGE' },
      { event: 'APPROVED' }, // Gitea's name, not ours
      { event: 'REQUEST_CHANGES' }, // must say what to change
      { event: 'COMMENT', body: '   ' }, // empty comment
      { event: 'APPROVE', extra: true }, // strict: unknown keys refused
      { event: 'APPROVE', sudo: 'kant_akshay' }, // can't choose who you act as
      { event: 'COMMENT', comments: [{ path: '', line: 1, body: 'x' }] },
      { event: 'COMMENT', comments: [{ path: 'a.js', line: 0, body: 'x' }] },
      { event: 'COMMENT', comments: [{ path: 'a.js', line: 1.5, body: 'x' }] },
      { event: 'COMMENT', comments: [{ path: 'a.js', line: 1, body: '' }] },
      { event: 'COMMENT', comments: tooMany },
      { event: 'COMMENT', comments: [{ path: 'a.js', body: 'x' }] }, // no line at all
      { event: 'COMMENT', comments: [{ path: 'a.js', line: 1, oldLine: 1, body: 'x' }] }, // both sides
      { event: 'COMMENT', comments: [{ path: 'a.js', oldLine: 0, body: 'x' }] },
      { event: 'COMMENT', body: 'x'.repeat(10_001) },
    ]) {
      assert.equal(
        (await call('POST', `${PR}/reviews`, { body })).status,
        400,
        JSON.stringify(body).slice(0, 80),
      );
    }
    assert.equal(calls.length, 0);
  });
});

test('POST review: merged/closed PR → 409; Gitea rejects (bad line) → 422; Gitea down → 502', async () => {
  await withServer({ prState: 'merged' }, async ({ call, calls }) => {
    assert.equal((await call('POST', `${PR}/reviews`, { body: { event: 'APPROVE' } })).status, 409);
    assert.equal(calls.length, 0);
  });
  await withServer(
    { gitea: { fail: { createPullReview: new GiteaApiError(422, 'line not in diff') } } },
    async ({ call }) => {
      const res = await call('POST', `${PR}/reviews`, { body: { event: 'APPROVE' } });
      assert.equal(res.status, 422);
      assert.match((await res.json()).error, /paths and line numbers/);
    },
  );
  await withServer(
    { gitea: { fail: { createPullReview: new GiteaApiError(0, 'fetch failed: ECONNREFUSED') } } },
    async ({ call }) => {
      assert.equal((await call('POST', `${PR}/reviews`, { body: { event: 'APPROVE' } })).status, 502);
    },
  );
});

test('POST review: Gitea timing out → 504 "may have been saved" (not "failed"), and it is never retried', async () => {
  await withServer(
    {
      gitea: {
        fail: { createPullReview: new GiteaApiError(0, 'timed out after 30000ms', { timedOut: true }) },
      },
    },
    async ({ call, calls }) => {
      const res = await call('POST', `${PR}/reviews`, {
        as: 'reviewer',
        body: { event: 'COMMENT', body: '', comments: [{ path: 'src/a.js', line: 2, body: 'Why?' }] },
      });
      assert.equal(res.status, 504);
      assert.match((await res.json()).error, /may still have been saved/);
      // Retrying a write whose outcome is unknown is exactly how duplicates happen.
      assert.equal(calls.filter((c) => c.name === 'createPullReview').length, 1);
    },
  );
});

test('POST review: needs the frontend Origin like every browser write (CSRF)', async () => {
  // call() always sends the right Origin, so build this request by hand.
  const world = setup();
  const app = createApp({
    config: { giteaWebhookSecret: 'x', frontendUrl: FRONTEND },
    withTransaction: (f) => f({}),
    makeStore: () => ({}),
    userStore: { findSessionUser: async () => USERS.reviewer },
    questStore: {},
    missionStore: world.missionStore,
    giteaApi: world.gitea,
    giteaOAuth: { isConfigured: false },
    logger: silentLogger,
  });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${PR}/reviews`, {
      method: 'POST',
      headers: {
        Origin: 'http://evil.test',
        Cookie: 'ql_session=reviewer',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ event: 'APPROVE' }),
    });
    assert.equal(res.status, 403);
  } finally {
    server.close();
  }
  assert.equal(world.calls.length, 0);
});
