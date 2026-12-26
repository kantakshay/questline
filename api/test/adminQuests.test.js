const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { hashToken } = require('../src/auth/tokens');
const { requireAdmin } = require('../src/http/security');
const { createQuestSchema, updateQuestSchema } = require('../src/quests/questSchemas');

const FRONTEND = 'http://localhost:5173';
const silentLogger = { error() {}, warn() {}, log() {} };

// Two sessions: one admin, one student.
const SESSIONS = {
  'admin-token': { id: 5, username: 'kant_akshay', role: 'admin', experience_level: 'senior' },
  'student-token': { id: 7, username: 'ravi', role: 'student', experience_level: 'junior' },
};
const fakeUserStore = {
  async findSessionUser(idHash) {
    const token = Object.keys(SESSIONS).find((t) => hashToken(t) === idHash);
    return token ? { ...SESSIONS[token] } : null;
  },
};

const row = (overrides = {}) => ({
  id: 1,
  slug: 'first-contact',
  title: 'First Contact',
  track: 'backend',
  language: 'javascript',
  difficulty: 'beginner',
  xp: 100,
  template_repo: 'questline-templates/first-contact',
  sort_order: 110,
  is_published: true,
  briefing: 'Agent, decode the signal log.',
  ...overrides,
});

const validQuest = {
  slug: 'signal-boost',
  title: 'Signal Boost',
  briefing: 'Agent, amplify the signal.',
  track: 'frontend',
  difficulty: 'beginner',
  xp: 120,
  templateRepo: 'questline-templates/signal-boost',
};

// In-memory quest store: behaves like Postgres for slugs (unique) and records calls.
function createFakeQuestStore({ fail = false } = {}) {
  const quests = [row(), row({ id: 2, slug: 'secret-draft', title: 'Secret Draft', is_published: false })];
  const calls = { create: [], update: [], list: 0, get: [] };
  return {
    calls,
    quests,
    async listAllQuests() {
      calls.list += 1;
      if (fail) throw new Error('database is down');
      return quests.map((q) => ({ ...q }));
    },
    async getQuestBySlug(slug) {
      calls.get.push(slug);
      return quests.find((q) => q.slug === slug) ?? null;
    },
    async createQuest(q) {
      calls.create.push(q);
      if (quests.some((existing) => existing.slug === q.slug)) return null;
      const saved = row({
        id: quests.length + 1,
        slug: q.slug,
        title: q.title,
        briefing: q.briefing,
        track: q.track,
        language: q.language,
        difficulty: q.difficulty,
        xp: q.xp,
        template_repo: q.templateRepo,
        sort_order: q.sortOrder,
        is_published: q.isPublished,
      });
      quests.push(saved);
      return saved;
    },
    async updateQuest(slug, changes) {
      calls.update.push({ slug, changes });
      const quest = quests.find((q) => q.slug === slug);
      if (!quest) return null;
      const columns = { templateRepo: 'template_repo', sortOrder: 'sort_order', isPublished: 'is_published' };
      for (const [k, v] of Object.entries(changes)) quest[columns[k] ?? k] = v;
      return { ...quest };
    },
  };
}

async function startServer(questStore = createFakeQuestStore()) {
  const app = createApp({
    config: { giteaWebhookSecret: 'x', frontendUrl: FRONTEND, cookieSecure: false },
    withTransaction: async () => {},
    makeStore: () => ({}),
    userStore: fakeUserStore,
    questStore,
    giteaOAuth: { isConfigured: false },
    logger: silentLogger,
  });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  // as: 'admin' | 'student' | null (signed out). origin: what the browser would send.
  const call = (method, path, { as = 'admin', body, origin = FRONTEND, rawBody } = {}) => {
    const headers = {};
    if (as) headers.Cookie = `ql_session=${as}-token`;
    if (origin) headers.Origin = origin;
    if (body !== undefined || rawBody !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(`${base}${path}`, {
      method,
      headers,
      body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  };
  return { server, call, questStore };
}

async function withServer(fn, store) {
  const ctx = await startServer(store);
  try {
    await fn(ctx);
  } finally {
    ctx.server.close();
  }
}

// ---- requireAdmin (unit) ---------------------------------------------------

function runMiddleware(user) {
  let statusCode = null;
  let payload = null;
  let nextCalled = false;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      payload = body;
      return this;
    },
  };
  requireAdmin({ user }, res, () => {
    nextCalled = true;
  });
  return { statusCode, payload, nextCalled };
}

test('requireAdmin lets an admin through', () => {
  assert.deepEqual(runMiddleware({ role: 'admin' }), { statusCode: null, payload: null, nextCalled: true });
});

test('requireAdmin: signed out is 401, a student is 403, and neither reaches the route', () => {
  const signedOut = runMiddleware(null);
  assert.equal(signedOut.statusCode, 401);
  assert.equal(signedOut.nextCalled, false);
  assert.deepEqual(signedOut.payload, { data: null, error: 'sign in required' });

  for (const user of [{ role: 'student' }, { role: 'Admin' }, { role: undefined }, {}]) {
    const result = runMiddleware(user);
    assert.equal(result.statusCode, 403, JSON.stringify(user));
    assert.equal(result.nextCalled, false);
  }
});

// ---- positive --------------------------------------------------------------

test('GET /api/admin/quests lists every quest, drafts included, with admin fields but no id', async () => {
  await withServer(async ({ call }) => {
    const res = await call('GET', '/api/admin/quests');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.error, null);
    assert.deepEqual(
      body.data.map((q) => [q.slug, q.isPublished]),
      [
        ['first-contact', true],
        ['secret-draft', false],
      ],
    );
    assert.deepEqual(Object.keys(body.data[0]).sort(), [
      'difficulty',
      'isPublished',
      'language',
      'slug',
      'sortOrder',
      'templateRepo',
      'title',
      'track',
      'xp',
    ]);
  });
});

test('GET /api/admin/quests/:slug opens a draft with its briefing', async () => {
  await withServer(async ({ call }) => {
    const res = await call('GET', '/api/admin/quests/secret-draft');
    assert.equal(res.status, 200);
    const { data } = await res.json();
    assert.equal(data.slug, 'secret-draft');
    assert.equal(data.isPublished, false);
    assert.equal(data.briefing, 'Agent, decode the signal log.');
    assert.equal('id' in data, false);
  });
});

test('POST /api/admin/quests creates a draft by default and answers 201', async () => {
  await withServer(async ({ call, questStore }) => {
    const res = await call('POST', '/api/admin/quests', { body: validQuest });
    assert.equal(res.status, 201);
    const { data, error } = await res.json();
    assert.equal(error, null);
    assert.equal(data.slug, 'signal-boost');
    assert.equal(data.templateRepo, 'questline-templates/signal-boost');
    // Defaults filled in by the schema:
    assert.equal(data.isPublished, false, 'new quests start as drafts');
    assert.equal(data.language, 'javascript');
    assert.equal(data.sortOrder, 0);
    assert.equal(questStore.calls.create.length, 1);
  });
});

test('POST trims the title and briefing before saving', async () => {
  await withServer(async ({ call, questStore }) => {
    await call('POST', '/api/admin/quests', {
      body: { ...validQuest, title: '  Signal Boost  ', briefing: '\n Agent, go. \n' },
    });
    assert.equal(questStore.calls.create[0].title, 'Signal Boost');
    assert.equal(questStore.calls.create[0].briefing, 'Agent, go.');
  });
});

test('PATCH /api/admin/quests/:slug changes only the fields sent', async () => {
  await withServer(async ({ call, questStore }) => {
    const res = await call('PATCH', '/api/admin/quests/secret-draft', {
      body: { isPublished: true, xp: 300 },
    });
    assert.equal(res.status, 200);
    const { data } = await res.json();
    assert.equal(data.isPublished, true);
    assert.equal(data.xp, 300);
    assert.equal(data.title, 'Secret Draft', 'untouched fields keep their value');
    assert.deepEqual(questStore.calls.update, [
      { slug: 'secret-draft', changes: { isPublished: true, xp: 300 } },
    ]);
  });
});

// ---- negative: who may call ------------------------------------------------

test('admin routes: signed out is 401, a student is 403, and the store is never touched', async () => {
  await withServer(async ({ call, questStore }) => {
    const requests = [
      ['GET', '/api/admin/quests'],
      ['GET', '/api/admin/quests/first-contact'],
      ['POST', '/api/admin/quests', validQuest],
      ['PATCH', '/api/admin/quests/first-contact', { xp: 1 }],
    ];
    for (const [method, path, body] of requests) {
      const signedOut = await call(method, path, { as: null, body });
      assert.equal(signedOut.status, 401, `${method} ${path} signed out`);

      const student = await call(method, path, { as: 'student', body });
      assert.equal(student.status, 403, `${method} ${path} as student`);
      assert.deepEqual(await student.json(), { data: null, error: 'mission control is for admins only' });
    }
    assert.equal(questStore.calls.list, 0);
    assert.equal(questStore.calls.get.length, 0);
    assert.equal(questStore.calls.create.length, 0);
    assert.equal(questStore.calls.update.length, 0);
  });
});

test('a student cannot become admin by sending role in the body', async () => {
  await withServer(async ({ call, questStore }) => {
    const res = await call('POST', '/api/admin/quests', {
      as: 'student',
      body: { ...validQuest, role: 'admin' },
    });
    assert.equal(res.status, 403);
    assert.equal(questStore.calls.create.length, 0);
  });
});

test('CSRF: a POST/PATCH from another site is blocked even with an admin cookie', async () => {
  await withServer(async ({ call, questStore }) => {
    for (const origin of ['https://evil.example', null]) {
      const post = await call('POST', '/api/admin/quests', { body: validQuest, origin });
      assert.equal(post.status, 403, `POST origin=${origin}`);
      const patch = await call('PATCH', '/api/admin/quests/first-contact', { body: { xp: 0 }, origin });
      assert.equal(patch.status, 403, `PATCH origin=${origin}`);
    }
    assert.equal(questStore.calls.create.length, 0);
    assert.equal(questStore.calls.update.length, 0);
  });
});

// ---- negative: what may be sent --------------------------------------------

test('POST with a slug that already exists is 409 Conflict', async () => {
  await withServer(async ({ call }) => {
    const res = await call('POST', '/api/admin/quests', { body: { ...validQuest, slug: 'first-contact' } });
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), {
      data: null,
      error: 'a quest with the slug "first-contact" already exists',
    });
  });
});

test('POST rejects invalid quests with 400 and a readable reason, before the database', async () => {
  const cases = [
    [{ ...validQuest, slug: 'Bad Slug' }, /slug/],
    [{ ...validQuest, title: '   ' }, /title/],
    [{ ...validQuest, title: 'x'.repeat(121) }, /title/],
    [{ ...validQuest, briefing: '' }, /briefing/],
    [{ ...validQuest, track: 'mobile' }, /track/],
    [{ ...validQuest, language: 'python' }, /language/],
    [{ ...validQuest, difficulty: 'legendary' }, /difficulty/],
    [{ ...validQuest, xp: -5 }, /xp/],
    [{ ...validQuest, xp: 12.5 }, /xp/],
    [{ ...validQuest, xp: '100' }, /xp/], // a string is not a number
    [{ ...validQuest, templateRepo: '../../etc' }, /templateRepo/],
    [{ ...validQuest, templateRepo: 'no-owner' }, /templateRepo/],
    [{ ...validQuest, isPublished: 'yes' }, /isPublished/],
    [{ ...validQuest, id: 99 }, /id/], // unknown key
    [{ ...validQuest, title: undefined }, /title/], // missing field (JSON drops undefined keys)
  ];
  await withServer(async ({ call, questStore }) => {
    for (const [body, field] of cases) {
      const res = await call('POST', '/api/admin/quests', { body });
      assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
      const json = await res.json();
      assert.equal(json.data, null);
      assert.match(json.error, field);
    }
    assert.equal(questStore.calls.create.length, 0, 'invalid quests must never reach the store');
  });
});

test('PATCH rejects an empty body, a slug change, unknown fields and bad values with 400', async () => {
  await withServer(async ({ call, questStore }) => {
    for (const body of [
      {},
      { slug: 'new-slug' },
      { hacked: true },
      { difficulty: 'legendary' },
      { xp: -1 },
    ]) {
      const res = await call('PATCH', '/api/admin/quests/first-contact', { body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal(questStore.calls.update.length, 0);
  });
});

test('PATCH an unknown quest is 404; a malformed slug is 400', async () => {
  await withServer(async ({ call }) => {
    const missing = await call('PATCH', '/api/admin/quests/ghost-quest', { body: { xp: 1 } });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { data: null, error: 'quest not found' });

    const bad = await call('PATCH', '/api/admin/quests/Bad_Slug', { body: { xp: 1 } });
    assert.equal(bad.status, 400);
    const badGet = await call('GET', '/api/admin/quests/Bad_Slug');
    assert.equal(badGet.status, 400);
  });
});

test('malformed JSON is a 400, not a crash', async () => {
  await withServer(async ({ call, questStore }) => {
    const res = await call('POST', '/api/admin/quests', { rawBody: '{"slug": "oops",' });
    assert.equal(res.status, 400);
    assert.equal(questStore.calls.create.length, 0);
  });
});

test('a body over the size limit is refused before reaching the route', async () => {
  await withServer(async ({ call, questStore }) => {
    const res = await call('POST', '/api/admin/quests', {
      body: { ...validQuest, briefing: 'x'.repeat(60_000) },
    });
    assert.equal(res.status, 413);
    assert.equal(questStore.calls.create.length, 0);
  });
});

test('a database failure is a generic 500 with no internals', async () => {
  await withServer(
    async ({ call }) => {
      const res = await call('GET', '/api/admin/quests');
      assert.equal(res.status, 500);
      assert.doesNotMatch(await res.text(), /database is down/);
    },
    createFakeQuestStore({ fail: true }),
  );
});

// ---- schema details --------------------------------------------------------

test('createQuestSchema accepts a full valid quest and keeps explicit values', () => {
  const parsed = createQuestSchema.parse({ ...validQuest, sortOrder: 15, isPublished: true });
  assert.equal(parsed.sortOrder, 15);
  assert.equal(parsed.isPublished, true);
});

test('updateQuestSchema accepts any single editable field', () => {
  for (const change of [
    { title: 'New' },
    { isPublished: false },
    { sortOrder: 0 },
    { templateRepo: 'org/repo.js' },
  ]) {
    assert.equal(updateQuestSchema.safeParse(change).success, true, JSON.stringify(change));
  }
});
