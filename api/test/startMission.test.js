const test = require('node:test');
const assert = require('node:assert/strict');
const { startMission, missionRepoName, MissionError } = require('../src/quests/startMission');
const { GiteaApiError } = require('../src/gitea/giteaApi');

const silentLogger = { error() {}, warn() {}, log() {} };
const config = { giteaMissionsOrg: 'questline-missions', giteaAdminLogin: 'kant_akshay' };
const user = { id: 7, gitea_login: 'ravi' };
const QUEST = {
  id: 3,
  slug: 'agent-dossier',
  title: 'Agent Dossier',
  template_repo: 'questline-templates/agent-dossier',
};

function setup({ quest = QUEST, enrolled = false, gitea = {} } = {}) {
  const enrollments = enrolled
    ? [{ user_id: user.id, quest_id: QUEST.id, repo_full_name: 'existing/repo' }]
    : [];
  const calls = [];
  const questStore = {
    getPublishedQuestForEnrollment: async (slug) => (quest && slug === quest.slug ? quest : null),
  };
  const missionStore = {
    async findEnrollment(userId, questId) {
      return enrollments.find((e) => e.user_id === userId && e.quest_id === questId) ?? null;
    },
    async insertEnrollment(row) {
      calls.push(['insertEnrollment', row]);
      if (gitea.raceLost) {
        enrollments.push({ user_id: row.userId, quest_id: row.questId, repo_full_name: 'winner/repo' });
        return false;
      }
      enrollments.push({ user_id: row.userId, quest_id: row.questId, repo_full_name: row.repoFullName });
      return true;
    },
  };
  const repo = { full_name: 'questline-missions/agent-dossier-ravi', clone_url: 'http://g/x.git' };
  const giteaApi = {
    isConfigured: gitea.isConfigured ?? true,
    async generateFromTemplate(args) {
      calls.push(['generate', args]);
      if (gitea.generateError) throw gitea.generateError;
      return repo;
    },
    async getRepo(owner, name) {
      calls.push(['getRepo', owner, name]);
      return gitea.existingRepo ?? null;
    },
    async addCollaborator(...args) {
      calls.push(['addCollaborator', ...args]);
      if (gitea.collaboratorError) throw gitea.collaboratorError;
    },
    async protectMainBranch(...args) {
      calls.push(['protect', ...args]);
      if (gitea.protectError) throw gitea.protectError;
    },
    async deleteRepo(...args) {
      calls.push(['deleteRepo', ...args]);
    },
    async editRepo(...args) {
      calls.push(['editRepo', ...args]);
    },
  };
  const run = () =>
    startMission({
      user,
      slug: 'agent-dossier',
      questStore,
      missionStore,
      giteaApi,
      config,
      logger: silentLogger,
    });
  const names = () => calls.map((c) => c[0]);
  return { run, calls, names, enrollments };
}

// ---- positive --------------------------------------------------------------

test('creates the repo from the template, gives the student write access, protects main, then enrolls', async () => {
  const s = setup();
  const { enrollment, created } = await s.run();
  assert.equal(created, true);
  assert.equal(enrollment.repo_full_name, 'questline-missions/agent-dossier-ravi');
  assert.deepEqual(s.names(), ['generate', 'addCollaborator', 'protect', 'insertEnrollment']);
  assert.deepEqual(s.calls[0][1], {
    templateOwner: 'questline-templates',
    templateName: 'agent-dossier',
    owner: 'questline-missions',
    name: 'agent-dossier-ravi',
    description: 'Agent Dossier: mission repo of ravi',
  });
  assert.deepEqual(s.calls[1], [
    'addCollaborator',
    'questline-missions',
    'agent-dossier-ravi',
    'ravi',
    'write',
  ]);
  assert.deepEqual(s.calls[2], ['protect', 'questline-missions', 'agent-dossier-ravi', 'kant_akshay']);
});

test('already enrolled: returns the same enrollment and never touches Gitea (idempotent)', async () => {
  const s = setup({ enrolled: true });
  const { enrollment, created } = await s.run();
  assert.equal(created, false);
  assert.equal(enrollment.repo_full_name, 'existing/repo');
  assert.deepEqual(s.names(), []);
});

test('repo already exists in Gitea (an earlier attempt crashed): reuse it instead of failing', async () => {
  const existing = { full_name: 'questline-missions/agent-dossier-ravi', clone_url: 'http://g/old.git' };
  const s = setup({ gitea: { generateError: new GiteaApiError(409, 'exists'), existingRepo: existing } });
  const { created } = await s.run();
  assert.equal(created, true);
  // The old repo isn't marked private, so it's locked down first.
  assert.deepEqual(s.names(), [
    'generate',
    'getRepo',
    'editRepo',
    'addCollaborator',
    'protect',
    'insertEnrollment',
  ]);
  assert.equal(s.calls.at(-1)[1].cloneUrl, 'http://g/old.git');
});

test('a reused repo from before repos were private is made private before access is granted', async () => {
  const old = { full_name: 'questline-missions/agent-dossier-ravi', clone_url: 'x', private: false };
  const s = setup({ gitea: { generateError: new GiteaApiError(409, 'exists'), existingRepo: old } });
  await s.run();
  assert.deepEqual(s.names(), [
    'generate',
    'getRepo',
    'editRepo',
    'addCollaborator',
    'protect',
    'insertEnrollment',
  ]);
  assert.deepEqual(s.calls[2], ['editRepo', 'questline-missions', 'agent-dossier-ravi', { private: true }]);

  // Already private, or freshly generated (created private): no extra call.
  const priv = setup({
    gitea: { generateError: new GiteaApiError(409, 'exists'), existingRepo: { ...old, private: true } },
  });
  await priv.run();
  assert.ok(!priv.names().includes('editRepo'));
  const fresh = setup();
  await fresh.run();
  assert.ok(!fresh.names().includes('editRepo'));
});

test('a reused repo that is already protected ("already exists" 422) still succeeds', async () => {
  const s = setup({ gitea: { protectError: new GiteaApiError(422, 'rule exists') } });
  const { created } = await s.run();
  assert.equal(created, true);
});

test("losing a double-click race returns the winner's enrollment, not an error", async () => {
  const s = setup({ gitea: { raceLost: true } });
  const { enrollment, created } = await s.run();
  assert.equal(created, false);
  assert.equal(enrollment.repo_full_name, 'winner/repo');
});

test('missionRepoName keeps Gitea-safe characters and lowercases', () => {
  assert.equal(missionRepoName('agent-dossier', 'Ravi.K'), 'agent-dossier-ravi.k');
  assert.equal(missionRepoName('x', 'we!rd user'), 'x-we-rd-user');
  assert.equal(missionRepoName('a'.repeat(100), 'b').length, 100);
});

// ---- negative --------------------------------------------------------------

test('unknown or unpublished quest → 404, nothing created', async () => {
  const s = setup({ quest: null });
  const err = await s.run().catch((e) => e);
  assert.ok(err instanceof MissionError);
  assert.equal(err.status, 404);
  assert.deepEqual(s.names(), []);
});

test('Gitea not configured → 503; user without Gitea login → 409', async () => {
  const s = setup({ gitea: { isConfigured: false } });
  assert.equal((await s.run().catch((e) => e)).status, 503);

  const noLogin = setup();
  const err = await startMission({
    user: { id: 7, gitea_login: null },
    slug: 'agent-dossier',
    questStore: { getPublishedQuestForEnrollment: async () => QUEST },
    missionStore: { findEnrollment: async () => null },
    giteaApi: { isConfigured: true },
    config,
  }).catch((e) => e);
  assert.equal(err.status, 409);
  assert.deepEqual(noLogin.names(), []);
});

test('template repo missing (404) → 503 with a "tell mission control" message', async () => {
  const s = setup({ gitea: { generateError: new GiteaApiError(404, 'no template') } });
  const err = await s.run().catch((e) => e);
  assert.equal(err.status, 503);
  assert.match(err.message, /template/);
  assert.ok(!s.names().includes('insertEnrollment'));
});

test('Gitea down while creating → 502, no enrollment row', async () => {
  const s = setup({ gitea: { generateError: new GiteaApiError(0, 'timed out') } });
  const err = await s.run().catch((e) => e);
  assert.equal(err.status, 502);
  assert.ok(!s.names().includes('insertEnrollment'));
});

test('granting access fails → the repo we just created is deleted (compensation), 502', async () => {
  const s = setup({ gitea: { collaboratorError: new GiteaApiError(500, 'boom') } });
  const err = await s.run().catch((e) => e);
  assert.equal(err.status, 502);
  assert.deepEqual(s.names(), ['generate', 'addCollaborator', 'deleteRepo']);
  assert.equal(s.enrollments.length, 0);
});

test('granting access fails on a REUSED repo → it is NOT deleted (we did not create it now)', async () => {
  const s = setup({
    gitea: {
      generateError: new GiteaApiError(409, 'exists'),
      existingRepo: { full_name: 'questline-missions/agent-dossier-ravi', clone_url: 'x' },
      collaboratorError: new GiteaApiError(500, 'boom'),
    },
  });
  await s.run().catch(() => {});
  assert.ok(!s.names().includes('deleteRepo'));
});
