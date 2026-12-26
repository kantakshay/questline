const test = require('node:test');
const assert = require('node:assert/strict');
const { syncRepoAccess } = require('../src/gitea/syncRepoAccess');
const { GiteaApiError } = require('../src/gitea/giteaApi');

const silentLogger = { log() {}, warn() {}, error() {} };

function fakeGitea(repos) {
  const calls = [];
  return {
    calls,
    async getRepo(owner, name) {
      calls.push(['getRepo', `${owner}/${name}`]);
      const repo = repos[`${owner}/${name}`];
      if (repo instanceof Error) throw repo;
      return repo ?? null;
    },
    async editRepo(owner, name, fields) {
      calls.push(['editRepo', `${owner}/${name}`, fields]);
      repos[`${owner}/${name}`].private = fields.private;
    },
    async addCollaborator(owner, name, login, permission) {
      calls.push(['addCollaborator', `${owner}/${name}`, login, permission]);
    },
  };
}

const run = (rows, gitea) =>
  syncRepoAccess({ rows, giteaApi: gitea, adminLogin: 'kant_akshay', logger: silentLogger });

test('makes public repos private, keeps the student on write and gives reviewers read', async () => {
  const gitea = fakeGitea({ 'm/a-ravi': { private: false }, 'm/b-asha': { private: true } });
  const summary = await run(
    [
      { repo_full_name: 'm/a-ravi', student_login: 'ravi', reviewer_logins: ['priya'] },
      { repo_full_name: 'm/b-asha', student_login: 'asha', reviewer_logins: [] },
    ],
    gitea,
  );
  assert.deepEqual(summary, { repos: 2, madePrivate: 1, grants: 1, missing: 0, failed: 0 });
  assert.deepEqual(gitea.calls, [
    ['getRepo', 'm/a-ravi'],
    ['editRepo', 'm/a-ravi', { private: true }],
    ['addCollaborator', 'm/a-ravi', 'ravi', 'write'],
    ['addCollaborator', 'm/a-ravi', 'priya', 'read'],
    ['getRepo', 'm/b-asha'],
    ['addCollaborator', 'm/b-asha', 'asha', 'write'],
  ]);
});

test('idempotent: a second run makes nothing private again', async () => {
  const gitea = fakeGitea({ 'm/a-ravi': { private: false } });
  const rows = [{ repo_full_name: 'm/a-ravi', student_login: 'ravi', reviewer_logins: ['priya'] }];
  await run(rows, gitea);
  const second = await run(rows, gitea);
  assert.equal(second.madePrivate, 0);
  assert.equal(gitea.calls.filter((c) => c[0] === 'editRepo').length, 1);
});

test('never grants the admin, and never downgrades the student to read', async () => {
  const gitea = fakeGitea({ 'm/a-ravi': { private: true } });
  await run(
    [
      {
        repo_full_name: 'm/a-ravi',
        student_login: 'ravi',
        reviewer_logins: ['Kant_Akshay', 'RAVI', 'priya'],
      },
    ],
    gitea,
  );
  const grants = gitea.calls.filter((c) => c[0] === 'addCollaborator');
  assert.deepEqual(grants, [
    ['addCollaborator', 'm/a-ravi', 'ravi', 'write'],
    ['addCollaborator', 'm/a-ravi', 'priya', 'read'],
  ]);
});

test('a repo missing in Gitea is skipped; a failing repo is counted and the rest still run', async () => {
  const gitea = fakeGitea({ 'm/broken': new GiteaApiError(500, 'boom'), 'm/ok': { private: false } });
  const summary = await run(
    [
      { repo_full_name: 'm/gone', student_login: 'x', reviewer_logins: ['y'] },
      { repo_full_name: 'm/broken', student_login: 'x', reviewer_logins: [] },
      { repo_full_name: 'm/ok', student_login: 'z', reviewer_logins: [] },
    ],
    gitea,
  );
  assert.deepEqual(summary, { repos: 3, madePrivate: 1, grants: 0, missing: 1, failed: 1 });
  assert.ok(!gitea.calls.some((c) => c[0] === 'addCollaborator' && c[1] === 'm/gone'));
});
