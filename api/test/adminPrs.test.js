const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { hashToken } = require('../src/auth/tokens');
const { GiteaApiError } = require('../src/gitea/giteaApi');

const FRONTEND = 'http://localhost:5173';
const silentLogger = { error() {}, warn() {}, log() {} };
const PR_PATH = '/api/admin/prs/questline-missions/agent-dossier-ravi/1';

const USERS = {
  'admin-token': {
    id: 5,
    username: 'kant_akshay',
    role: 'admin',
    experience_level: 'senior',
    gitea_login: 'kant_akshay',
  },
  'student-token': {
    id: 7,
    username: 'ravi',
    role: 'student',
    experience_level: 'junior',
    gitea_login: 'ravi',
  },
};

// A tiny fake world: our DB's view of PR #1, and Gitea's view of it.
function setup({ merge = 'ok', giteaState = 'merged-after-merge', dbState = 'open', aiReview = true } = {}) {
  const db = { prState: dbState, verdicts: [], completions: 0, deliveries: 0 };
  let giteaMerged = giteaState === 'already-merged';
  const gitea = {
    isConfigured: true,
    mergeCalls: 0,
    async mergePullRequest() {
      gitea.mergeCalls += 1;
      if (merge === 'not-mergeable') throw new GiteaApiError(405, 'not mergeable');
      if (giteaState === 'merged-after-merge') giteaMerged = true;
      if (merge === 'timeout') throw new GiteaApiError(0, 'timed out after 60000ms');
      if (merge === 'server-error') throw new GiteaApiError(500, 'Merge: git push:');
      return null;
    },
    async getPullRequest(owner, name, number) {
      if (giteaState === 'gone') return null;
      return {
        id: 900,
        number,
        state: giteaMerged ? 'closed' : 'open',
        merged: giteaMerged,
        merged_by: giteaMerged ? { login: 'kant_akshay' } : null,
        merged_at: giteaMerged ? '2026-12-24T08:38:12Z' : null,
        user: { login: 'ravi' },
        head: { sha: 'abc' },
        html_url: 'http://gitea.test/pr/1',
        title: 'Dossier',
      };
    },
  };
  // The reconciler runs the real webhook handler code on this fake store.
  const makeStore = () => ({
    async findEnrollmentByRepo() {
      return { id: 10, quest_id: 3, user_id: 7 };
    },
    async findUserByGiteaLogin(login) {
      return Object.values(USERS).find((u) => u.gitea_login === login) ?? null;
    },
    async upsertPullRequest() {
      return { id: 1, state: db.prState, review_status: 'awaiting_review', head_sha: 'abc' };
    },
    async updatePullRequest(id, fields) {
      if (fields.state) db.prState = fields.state;
    },
    async setEnrollmentStatus() {},
    async recordCompletion() {
      db.completions += 1;
      return db.completions === 1;
    },
    async recordFinalOutcome() {},
  });
  const adminStore = {
    async listOpenPullRequests() {
      return db.prState === 'open'
        ? [
            {
              repo_full_name: 'questline-missions/agent-dossier-ravi',
              number: 1,
              title: 'Dossier',
              html_url: 'http://gitea.test/pr/1',
              author_login: 'ravi',
              review_status: 'awaiting_review',
              opened_at: '2026-12-24',
              quest_slug: 'agent-dossier',
              quest_title: 'Agent Dossier',
              reviewers: ['kant_akshay'],
              ai_reviews: 0,
            },
          ]
        : [];
    },
    async findPullRequest(fullName, number) {
      if (fullName.toLowerCase() !== 'questline-missions/agent-dossier-ravi' || number !== 1) return null;
      return { id: 1, repo_full_name: 'questline-missions/agent-dossier-ravi', number: 1, state: db.prState };
    },
    async recordAiVerdict(v) {
      if (!aiReview) return null;
      db.verdicts.push(v);
      return { verdict: v.verdict, decided_at: '2026-12-24T09:00:00Z' };
    },
    async listQuestGraduates(slug) {
      return slug === 'agent-dossier'
        ? [
            {
              gitea_login: 'priya',
              display_name: 'Priya',
              completed_at: '2026-12-01',
              last_assigned_at: null,
            },
          ]
        : [];
    },
  };
  return { db, gitea, makeStore, adminStore };
}

async function startServer(opts) {
  const world = setup(opts);
  const app = createApp({
    config: {
      giteaWebhookSecret: 'x',
      frontendUrl: FRONTEND,
      giteaAdminLogin: 'kant_akshay',
      giteaBaseUrl: 'http://gitea.test',
    },
    withTransaction: (fn) => fn({}),
    makeStore: world.makeStore,
    userStore: {
      async findSessionUser(idHash) {
        const t = Object.keys(USERS).find((k) => hashToken(k) === idHash);
        return t ? { ...USERS[t] } : null;
      },
    },
    questStore: {},
    adminStore: world.adminStore,
    giteaApi: world.gitea,
    giteaOAuth: { isConfigured: false },
    logger: silentLogger,
  });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, { as = 'admin', body } = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: FRONTEND,
        ...(as ? { Cookie: `ql_session=${as}-token` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { server, call, ...world };
}

async function withServer(opts, fn) {
  const ctx = await startServer(opts);
  try {
    await fn(ctx);
  } finally {
    ctx.server.close();
  }
}

// ---- queue -----------------------------------------------------------------

test('GET /api/admin/prs lists open PRs with quest, reviewers and AI review count', async () => {
  await withServer({}, async ({ call }) => {
    const { data } = await (await call('GET', '/api/admin/prs')).json();
    assert.equal(data.length, 1);
    assert.deepEqual(data[0].reviewers, ['kant_akshay']);
    assert.equal(data[0].questTitle, 'Agent Dossier');
    assert.equal('id' in data[0], false);
  });
});

test('admin PR routes: signed out 401, student 403, and Gitea is never called', async () => {
  await withServer({}, async ({ call, gitea }) => {
    for (const [method, path] of [
      ['GET', '/api/admin/prs'],
      ['POST', `${PR_PATH}/merge`],
      ['POST', `${PR_PATH}/sync`],
      ['PUT', `${PR_PATH}/ai-verdict`],
      ['GET', '/api/admin/quests/agent-dossier/reviewers'],
    ]) {
      assert.equal((await call(method, path, { as: null })).status, 401, `${method} ${path}`);
      assert.equal((await call(method, path, { as: 'student' })).status, 403, `${method} ${path}`);
    }
    assert.equal(gitea.mergeCalls, 0);
  });
});

// ---- merge + reconciliation --------------------------------------------------

test('merge: Gitea merges → we reconcile at once → 200 merged, completion recorded', async () => {
  await withServer({}, async ({ call, db }) => {
    const res = await call('POST', `${PR_PATH}/merge`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).data.state, 'merged');
    assert.equal(db.prState, 'merged');
    assert.equal(db.completions, 1);
  });
});

test('merge: Gitea times out BUT did merge → still 200 merged (timeout ≠ failure)', async () => {
  await withServer({ merge: 'timeout' }, async ({ call, db }) => {
    const res = await call('POST', `${PR_PATH}/merge`);
    assert.equal(res.status, 200);
    assert.equal(db.prState, 'merged');
  });
});

test('merge: Gitea answers 500 although it merged (seen in real testing) → 200 merged', async () => {
  await withServer({ merge: 'server-error' }, async ({ call, db }) => {
    assert.equal((await call('POST', `${PR_PATH}/merge`)).status, 200);
    assert.equal(db.completions, 1);
  });
});

test('merge: Gitea times out and did NOT merge → 502 telling the admin to Sync later', async () => {
  await withServer({ merge: 'timeout', giteaState: 'never-merges' }, async ({ call, db }) => {
    const res = await call('POST', `${PR_PATH}/merge`);
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /Sync/);
    assert.equal(db.prState, 'open');
  });
});

test('merge: accepted but Gitea not done yet → 202 merging', async () => {
  await withServer({ giteaState: 'never-merges' }, async ({ call }) => {
    const res = await call('POST', `${PR_PATH}/merge`);
    assert.equal(res.status, 202);
    assert.equal((await res.json()).data.state, 'merging');
  });
});

test('merge: not mergeable (405) → 409; already merged → 409 without calling Gitea', async () => {
  await withServer({ merge: 'not-mergeable' }, async ({ call }) => {
    assert.equal((await call('POST', `${PR_PATH}/merge`)).status, 409);
  });
  await withServer({ dbState: 'merged' }, async ({ call, gitea }) => {
    const res = await call('POST', `${PR_PATH}/merge`);
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /already merged/);
    assert.equal(gitea.mergeCalls, 0);
  });
});

test('merge: unknown PR 404, malformed address 400', async () => {
  await withServer({}, async ({ call, gitea }) => {
    assert.equal((await call('POST', '/api/admin/prs/questline-missions/other/1/merge')).status, 404);
    for (const path of [
      '/api/admin/prs/questline-missions/agent-dossier-ravi/0/merge',
      '/api/admin/prs/questline-missions/agent-dossier-ravi/abc/merge',
      '/api/admin/prs/.hidden/repo/1/merge',
    ]) {
      assert.equal((await call('POST', path)).status, 400, path);
    }
    assert.equal(gitea.mergeCalls, 0);
  });
});

test('sync applies a merge whose webhook never arrived, and is idempotent', async () => {
  await withServer({ giteaState: 'already-merged' }, async ({ call, db }) => {
    const first = await call('POST', `${PR_PATH}/sync`);
    assert.equal((await first.json()).data.state, 'merged');
    await call('POST', `${PR_PATH}/sync`);
    assert.equal(db.prState, 'merged');
    assert.equal(db.completions, 2, 'the handler ran twice…');
    // …but the store's ON CONFLICT DO NOTHING means only the first call created a completion
    // (recordCompletion returned true once). The real SQL is covered by the integration tests.
  });
});

test('sync: an open PR stays open; a PR deleted in Gitea is 404', async () => {
  await withServer({ giteaState: 'never-merges' }, async ({ call, db }) => {
    assert.equal((await (await call('POST', `${PR_PATH}/sync`)).json()).data.state, 'open');
    assert.equal(db.prState, 'open');
  });
  await withServer({ giteaState: 'gone' }, async ({ call }) => {
    assert.equal((await call('POST', `${PR_PATH}/sync`)).status, 404);
  });
});

// ---- AI verdict ------------------------------------------------------------

test('AI verdict: approved / rejected / edited (with body) are recorded with who decided', async () => {
  await withServer({}, async ({ call, db }) => {
    for (const body of [
      { verdict: 'approved' },
      { verdict: 'rejected', notes: 'Missed the bug' },
      { verdict: 'edited', editedBody: 'Better comment' },
    ]) {
      const res = await call('PUT', `${PR_PATH}/ai-verdict`, { body });
      assert.equal(res.status, 200, JSON.stringify(body));
    }
    assert.deepEqual(
      db.verdicts.map((v) => [v.verdict, v.editedBody, v.decidedByUserId]),
      [
        ['approved', null, 5],
        ['rejected', null, 5],
        ['edited', 'Better comment', 5],
      ],
    );
  });
});

test('AI verdict: invalid bodies are 400; a PR without an AI review is 404', async () => {
  await withServer({}, async ({ call, db }) => {
    for (const body of [{}, { verdict: 'meh' }, { verdict: 'edited' }, { verdict: 'approved', extra: 1 }]) {
      assert.equal((await call('PUT', `${PR_PATH}/ai-verdict`, { body })).status, 400, JSON.stringify(body));
    }
    assert.equal(db.verdicts.length, 0);
  });
  await withServer({ aiReview: false }, async ({ call }) => {
    const res = await call('PUT', `${PR_PATH}/ai-verdict`, { body: { verdict: 'approved' } });
    assert.equal(res.status, 404);
    assert.match((await res.json()).error, /no AI review/);
  });
});

test('GET /api/admin/quests/:slug/reviewers lists graduates; bad slug 400', async () => {
  await withServer({}, async ({ call }) => {
    const { data } = await (await call('GET', '/api/admin/quests/agent-dossier/reviewers')).json();
    assert.deepEqual(data, [
      { giteaLogin: 'priya', displayName: 'Priya', completedAt: '2026-12-01', lastAssignedAt: null },
    ]);
    assert.equal((await call('GET', '/api/admin/quests/Bad_Slug/reviewers')).status, 400);
  });
});
