const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { hashToken } = require('../src/auth/tokens');
const { newApiToken, TOKEN_PREFIX } = require('../src/api/meRouter');

const FRONTEND = 'http://localhost:5173';
const silentLogger = { error() {}, warn() {}, log() {} };
const RAVI = { id: 7, username: 'ravi', role: 'student', experience_level: 'junior', gitea_login: 'ravi' };

const ENROLLMENT_ROW = {
  quest_slug: 'agent-dossier',
  quest_title: 'Agent Dossier',
  track: 'frontend',
  difficulty: 'beginner',
  xp: 100,
  status: 'in_review',
  repo_full_name: 'questline-missions/agent-dossier-ravi',
  clone_url: 'http://gitea.test/questline-missions/agent-dossier-ravi.git',
  started_at: '2026-12-01T10:00:00.000Z',
  completed_at: null,
  pr_number: 1,
  pr_url: 'http://gitea.test/questline-missions/agent-dossier-ravi/pulls/1',
  pr_state: 'open',
  pr_review_status: 'awaiting_review',
};

// Fake user store with sessions AND API tokens (in memory).
function createUserStore() {
  const tokens = []; // { public_id, user_id, name, token_hash, token_hint, revoked }
  let nextId = 1;
  return {
    tokens,
    async findSessionUser(idHash) {
      return idHash === hashToken('ravi-session') ? { ...RAVI } : null;
    },
    async listApiTokens(userId) {
      return tokens
        .filter((t) => t.user_id === userId && !t.revoked)
        .map((t) => ({ ...t, created_at: '2026-12-01', last_used_at: t.last_used_at ?? null }));
    },
    async createApiToken({ userId, name, tokenHash, tokenHint }) {
      const row = {
        public_id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
        user_id: userId,
        name,
        token_hash: tokenHash,
        token_hint: tokenHint,
        created_at: '2026-12-01',
        last_used_at: null,
      };
      tokens.push(row);
      return row;
    },
    async revokeApiToken(userId, publicId) {
      const t = tokens.find((x) => x.public_id === publicId && x.user_id === userId && !x.revoked);
      if (!t) return false;
      t.revoked = true;
      return true;
    },
    async findApiTokenUser(tokenHash) {
      const t = tokens.find((x) => x.token_hash === tokenHash && !x.revoked);
      if (!t) return null;
      t.last_used_at = 'now';
      return { ...RAVI };
    },
  };
}

function createMissionStore() {
  return {
    async listEnrollments() {
      return [{ ...ENROLLMENT_ROW, id: 99, user_id: 7 }];
    },
    async findEnrollmentBySlug(userId, slug) {
      return slug === 'agent-dossier' ? { ...ENROLLMENT_ROW } : null;
    },
    async getProgress() {
      return {
        quests_done: 1,
        quests_total: 6,
        xp: 100,
        prs_merged: 1,
        reviews_given: 2,
        reviews_waiting: 1,
      };
    },
    async listReviewAssignments() {
      return [
        {
          assignment_status: 'assigned',
          assigned_at: '2026-12-02',
          completed_at: null,
          repo_full_name: 'questline-missions/agent-dossier-priya',
          number: 4,
          title: 'Priya dossier',
          html_url: 'http://gitea.test/x/pulls/4',
          author_login: 'priya',
          state: 'open',
          review_status: 'awaiting_review',
          quest_slug: 'agent-dossier',
          quest_title: 'Agent Dossier',
        },
      ];
    },
    async findEnrollment() {
      return null;
    },
  };
}

async function startServer({ startMissionResult } = {}) {
  const userStore = createUserStore();
  const questStore = {
    async listPublishedQuests() {
      return [];
    },
    async getPublishedQuestBySlug(slug) {
      return slug === 'agent-dossier'
        ? {
            slug,
            title: 'Agent Dossier',
            track: 'frontend',
            language: 'javascript',
            difficulty: 'beginner',
            xp: 100,
            briefing: 'Go.',
          }
        : null;
    },
    async getPublishedQuestForEnrollment(slug) {
      return slug === 'agent-dossier'
        ? { id: 3, slug, title: 'Agent Dossier', template_repo: 't/agent-dossier' }
        : null;
    },
  };
  const missionStore = createMissionStore();
  const gitea = { isConfigured: true, calls: 0 };
  const enrolled = [];
  Object.assign(missionStore, {
    async findEnrollment(userId, questId) {
      return enrolled.find((e) => e.user_id === userId && e.quest_id === questId) ?? null;
    },
    async insertEnrollment({ userId, questId, repoFullName, cloneUrl }) {
      enrolled.push({
        ...ENROLLMENT_ROW,
        user_id: userId,
        quest_id: questId,
        repo_full_name: repoFullName,
        clone_url: cloneUrl,
        status: 'in_progress',
        pr_number: null,
      });
      return true;
    },
  });
  Object.assign(gitea, {
    async generateFromTemplate() {
      gitea.calls += 1;
      if (startMissionResult === 'gitea-down') throw Object.assign(new Error('down'), { status: 0 });
      return { full_name: 'questline-missions/agent-dossier-ravi', clone_url: 'http://gitea.test/m.git' };
    },
    async getRepo() {
      return null;
    },
    async addCollaborator() {},
    async protectMainBranch() {},
    async deleteRepo() {},
  });

  const app = createApp({
    config: {
      giteaWebhookSecret: 'x',
      frontendUrl: FRONTEND,
      cookieSecure: false,
      giteaBaseUrl: 'http://gitea.test',
      giteaMissionsOrg: 'questline-missions',
      giteaAdminLogin: 'kant_akshay',
    },
    withTransaction: async () => {},
    makeStore: () => ({}),
    userStore,
    questStore,
    missionStore,
    giteaApi: gitea,
    giteaOAuth: { isConfigured: false },
    logger: silentLogger,
  });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, { auth = 'cookie', token, origin = FRONTEND, body } = {}) => {
    const headers = {};
    if (auth === 'cookie') headers.Cookie = 'ql_session=ravi-session';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (origin) headers.Origin = origin;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  return { server, call, userStore, gitea, enrolled };
}

async function withServer(fn, opts) {
  const ctx = await startServer(opts);
  try {
    await fn(ctx);
  } finally {
    ctx.server.close();
  }
}

// ---- M3: start a mission ---------------------------------------------------

test('POST /api/quests/:slug/enroll creates the mission (201), then answers 200 with the same one', async () => {
  await withServer(async ({ call, gitea }) => {
    const first = await call('POST', '/api/quests/agent-dossier/enroll');
    assert.equal(first.status, 201);
    const { data } = await first.json();
    assert.equal(data.repoFullName, 'questline-missions/agent-dossier-ravi');
    assert.equal(data.cloneUrl, 'http://gitea.test/m.git');
    assert.equal(data.repoUrl, 'http://gitea.test/questline-missions/agent-dossier-ravi');
    assert.equal(data.status, 'in_progress');
    assert.equal('id' in data || 'user_id' in data || 'quest_id' in data, false, 'no internal ids');

    const again = await call('POST', '/api/quests/agent-dossier/enroll');
    assert.equal(again.status, 200);
    assert.equal(gitea.calls, 1, 'the second click never reaches Gitea');
  });
});

test('enroll: signed out 401, bad slug 400, unknown quest 404, cross-site 403', async () => {
  await withServer(async ({ call, gitea }) => {
    assert.equal((await call('POST', '/api/quests/agent-dossier/enroll', { auth: null })).status, 401);
    assert.equal((await call('POST', '/api/quests/Bad_Slug/enroll')).status, 400);
    assert.equal((await call('POST', '/api/quests/ghost-quest/enroll')).status, 404);
    assert.equal(
      (await call('POST', '/api/quests/agent-dossier/enroll', { origin: 'https://evil.example' })).status,
      403,
    );
    assert.equal(gitea.calls, 0);
  });
});

test('enroll: Gitea down → 502 with a friendly message, no enrollment', async () => {
  await withServer(
    async ({ call, enrolled }) => {
      const res = await call('POST', '/api/quests/agent-dossier/enroll');
      assert.equal(res.status, 502);
      assert.match((await res.json()).error, /couldn't create your repo/);
      assert.equal(enrolled.length, 0);
    },
    { startMissionResult: 'gitea-down' },
  );
});

test('GET /api/quests/:slug includes your enrollment so the page can show the clone command', async () => {
  await withServer(async ({ call }) => {
    const { data } = await (await call('GET', '/api/quests/agent-dossier')).json();
    assert.equal(data.enrollment.cloneUrl, ENROLLMENT_ROW.clone_url);
    assert.deepEqual(data.enrollment.pullRequest, {
      number: 1,
      url: ENROLLMENT_ROW.pr_url,
      state: 'open',
      reviewStatus: 'awaiting_review',
    });
  });
});

// ---- M4/M5/M6: my missions, progress, reviews ------------------------------

test('GET /api/me/enrollments, /progress and /reviews return your data without internal ids', async () => {
  await withServer(async ({ call }) => {
    const missions = await (await call('GET', '/api/me/enrollments')).json();
    assert.equal(missions.data.length, 1);
    assert.equal(missions.data[0].questSlug, 'agent-dossier');
    assert.equal(JSON.stringify(missions).includes('"id"'), false);
    assert.equal(JSON.stringify(missions).includes('user_id'), false);

    const progress = await (await call('GET', '/api/me/progress')).json();
    assert.deepEqual(progress.data, {
      questsDone: 1,
      questsTotal: 6,
      xp: 100,
      prsMerged: 1,
      reviewsGiven: 2,
      reviewsWaiting: 1,
    });

    const reviews = await (await call('GET', '/api/me/reviews')).json();
    assert.equal(reviews.data[0].authorLogin, 'priya');
    assert.equal(reviews.data[0].status, 'assigned');
  });
});

test('/api/me/* needs sign-in (401 in the { data, error } envelope)', async () => {
  await withServer(async ({ call }) => {
    for (const path of ['/api/me/enrollments', '/api/me/progress', '/api/me/reviews', '/api/me/tokens']) {
      const res = await call('GET', path, { auth: null });
      assert.equal(res.status, 401, path);
      assert.deepEqual(await res.json(), { data: null, error: 'sign in required' });
    }
  });
});

// ---- M10: CLI tokens ------------------------------------------------------

test('newApiToken: ql_pat_ prefix, random, and only the hash is meant for storage', () => {
  const a = newApiToken();
  const b = newApiToken();
  assert.ok(a.token.startsWith(TOKEN_PREFIX));
  assert.ok(a.token.length > 40);
  assert.notEqual(a.token, b.token);
  assert.equal(a.tokenHash, hashToken(a.token));
  assert.equal(a.tokenHint, a.token.slice(-4));
});

test('token lifecycle: create (shown once) → use as Bearer → list shows a hint only → revoke → 401', async () => {
  await withServer(async ({ call, userStore }) => {
    const created = await call('POST', '/api/me/tokens', { body: { name: 'my laptop' } });
    assert.equal(created.status, 201);
    const { data } = await created.json();
    assert.ok(data.token.startsWith('ql_pat_'));
    assert.equal(userStore.tokens[0].token_hash, hashToken(data.token), 'stored as a hash');
    assert.equal(JSON.stringify(userStore.tokens).includes(data.token), false, 'plain token never stored');

    // The CLI: bearer only, no cookie, no Origin header.
    const viaToken = await call('GET', '/api/me/progress', { auth: null, token: data.token, origin: null });
    assert.equal(viaToken.status, 200);

    const list = await (await call('GET', '/api/me/tokens')).json();
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0].hint, `ql_pat_…${data.token.slice(-4)}`);
    assert.equal('token' in list.data[0], false, 'a listed token can never be read back');
    assert.equal(list.data[0].lastUsedAt, 'now');

    assert.equal((await call('DELETE', `/api/me/tokens/${data.id}`)).status, 204);
    assert.equal((await call('GET', '/api/me/progress', { auth: null, token: data.token })).status, 401);
    assert.equal((await call('DELETE', `/api/me/tokens/${data.id}`)).status, 404, 'revoking twice');
  });
});

test('a bearer token cannot create, list or revoke tokens (only a browser session can)', async () => {
  await withServer(async ({ call }) => {
    const { data } = await (await call('POST', '/api/me/tokens', { body: { name: 'cli' } })).json();
    for (const [method, path, body] of [
      ['GET', '/api/me/tokens'],
      ['POST', '/api/me/tokens', { name: 'more' }],
      ['DELETE', `/api/me/tokens/${data.id}`],
    ]) {
      const res = await call(method, path, { auth: null, token: data.token, body });
      assert.equal(res.status, 403, `${method} ${path}`);
    }
  });
});

test('bearer requests skip the Origin check, but then ignore cookies entirely', async () => {
  await withServer(async ({ call }) => {
    // Bogus bearer + a valid cookie: must NOT fall back to the cookie (CSRF guard bypass).
    const res = await call('POST', '/api/quests/agent-dossier/enroll', {
      token: 'ql_pat_bogus',
      origin: null,
    });
    assert.equal(res.status, 401);
    const notOurs = await call('GET', '/api/me/progress', { token: 'some-other-token' });
    assert.equal(notOurs.status, 401);
  });
});

test('token validation: name required (1-60 chars), strict body, at most 10 tokens', async () => {
  await withServer(async ({ call }) => {
    for (const body of [
      {},
      { name: '' },
      { name: '   ' },
      { name: 'x'.repeat(61) },
      { name: 'ok', admin: true },
    ]) {
      assert.equal((await call('POST', '/api/me/tokens', { body })).status, 400, JSON.stringify(body));
    }
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await call('POST', '/api/me/tokens', { body: { name: `t${i}` } })).status, 201);
    }
    const tooMany = await call('POST', '/api/me/tokens', { body: { name: 'eleven' } });
    assert.equal(tooMany.status, 409);
  });
});

test('revoking: a malformed id is 404 (not 500), and a cross-site DELETE is blocked', async () => {
  await withServer(async ({ call }) => {
    assert.equal((await call('DELETE', '/api/me/tokens/not-a-uuid')).status, 404);
    assert.equal((await call('DELETE', '/api/me/tokens/1')).status, 404);
    const { data } = await (await call('POST', '/api/me/tokens', { body: { name: 'cli' } })).json();
    assert.equal(
      (await call('DELETE', `/api/me/tokens/${data.id}`, { origin: 'https://evil.example' })).status,
      403,
    );
  });
});
