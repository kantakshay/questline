const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { hashToken } = require('../src/auth/tokens');

const FRONTEND = 'http://localhost:5173';
const GOOD_TOKEN = 'valid-session-token';
const silentLogger = { error() {}, warn() {}, log() {} };

const student = { id: 7, username: 'ravi', role: 'student', experience_level: 'junior' };

// Only one session exists: the cookie value GOOD_TOKEN.
const fakeUserStore = {
  async findSessionUser(idHash) {
    return idHash === hashToken(GOOD_TOKEN) ? { ...student } : null;
  },
};

const PUBLISHED = [
  {
    // Extra columns on purpose: the API must not pass internal fields through.
    id: 1,
    slug: 'first-contact',
    title: 'First Contact',
    track: 'backend',
    language: 'javascript',
    difficulty: 'beginner',
    xp: 100,
    briefing: 'Agent, decode the signal log.',
    template_repo: 'questline-templates/first-contact',
    is_published: true,
  },
  {
    id: 2,
    slug: 'relay-station',
    title: 'Relay Station',
    track: 'backend',
    language: 'javascript',
    difficulty: 'intermediate',
    xp: 250,
    briefing: 'Agent, build the relay.',
    template_repo: 'questline-templates/relay-station',
    is_published: true,
  },
];

function createFakeQuestStore({ fail = false } = {}) {
  const calls = { bySlug: [] };
  return {
    calls,
    async listPublishedQuests() {
      if (fail) throw new Error('database is down');
      return PUBLISHED.map((q) => ({ ...q }));
    },
    async getPublishedQuestBySlug(slug) {
      calls.bySlug.push(slug);
      if (fail) throw new Error('database is down');
      return PUBLISHED.find((q) => q.slug === slug) ?? null; // drafts are never "published", so never found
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
  const get = (path, { signedIn = true } = {}) =>
    fetch(`${base}${path}`, { headers: signedIn ? { Cookie: `ql_session=${GOOD_TOKEN}` } : {} });
  return { server, get, questStore };
}

// ---- positive --------------------------------------------------------------

test('GET /api/quests lists published quests as summaries in { data, error } shape', async () => {
  const { server, get } = await startServer();
  try {
    const res = await get('/api/quests');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.error, null);
    assert.deepEqual(body.data, [
      {
        slug: 'first-contact',
        title: 'First Contact',
        track: 'backend',
        language: 'javascript',
        difficulty: 'beginner',
        xp: 100,
      },
      {
        slug: 'relay-station',
        title: 'Relay Station',
        track: 'backend',
        language: 'javascript',
        difficulty: 'intermediate',
        xp: 250,
      },
    ]);
  } finally {
    server.close();
  }
});

test('GET /api/quests/:slug returns the full briefing', async () => {
  const { server, get } = await startServer();
  try {
    const res = await get('/api/quests/first-contact');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.error, null);
    assert.deepEqual(body.data, {
      slug: 'first-contact',
      title: 'First Contact',
      track: 'backend',
      language: 'javascript',
      difficulty: 'beginner',
      xp: 100,
      briefing: 'Agent, decode the signal log.',
      enrollment: null, // this student hasn't started the mission
    });
  } finally {
    server.close();
  }
});

test('quest responses never leak internal columns (id, template_repo, is_published)', async () => {
  const { server, get } = await startServer();
  try {
    const list = await (await get('/api/quests')).json();
    const detail = await (await get('/api/quests/relay-station')).json();
    for (const quest of [...list.data, detail.data]) {
      assert.equal('id' in quest, false);
      assert.equal('template_repo' in quest, false);
      assert.equal('is_published' in quest, false);
    }
  } finally {
    server.close();
  }
});

// ---- negative --------------------------------------------------------------

test('quest routes require sign-in (401) and never touch the store when signed out', async () => {
  const { server, get, questStore } = await startServer();
  try {
    for (const path of ['/api/quests', '/api/quests/first-contact']) {
      const res = await get(path, { signedIn: false });
      assert.equal(res.status, 401, path);
    }
    assert.equal(questStore.calls.bySlug.length, 0);
  } finally {
    server.close();
  }
});

test('an unknown or unpublished slug is 404 in { data: null, error } shape', async () => {
  const { server, get } = await startServer();
  try {
    const res = await get('/api/quests/secret-draft-quest');
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { data: null, error: 'quest not found' });
  } finally {
    server.close();
  }
});

test('a malformed slug is rejected with 400 before reaching the database', async () => {
  const { server, get, questStore } = await startServer();
  try {
    const bad = [
      'First-Contact', // uppercase
      'first%20contact', // space
      'first_contact', // underscore
      "x'%20OR%20'1'%3D'1", // SQL-looking
      'a'.repeat(101), // too long
    ];
    for (const slug of bad) {
      const res = await get(`/api/quests/${slug}`);
      assert.equal(res.status, 400, slug);
      assert.deepEqual(await res.json(), { data: null, error: 'invalid quest slug' });
    }
    assert.equal(questStore.calls.bySlug.length, 0, 'bad slugs must not be queried');
  } finally {
    server.close();
  }
});

test('a database failure becomes a generic JSON 500 with no internal details', async () => {
  const { server, get } = await startServer(createFakeQuestStore({ fail: true }));
  try {
    const res = await get('/api/quests');
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.error, 'internal server error');
    assert.doesNotMatch(JSON.stringify(body), /database is down/);
  } finally {
    server.close();
  }
});

test('unknown /api routes answer with JSON 404, not an HTML "Cannot GET" page', async () => {
  const { server, get } = await startServer();
  try {
    const res = await get('/api/does-not-exist');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await res.json(), { data: null, error: 'not found' });
  } finally {
    server.close();
  }
});
