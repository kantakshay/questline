// Make Gitea's repo permissions match Questline's rules, for every mission repo:
//   - the repo is private
//   - the student has write access
//   - every reviewer still assigned to one of its PRs has read access
//   - (the admin is a site admin: sees everything, never added)
//
// Run by `npm run gitea:sync-access`: once to move repos created before they were private, and
// any time a grant was missed (Gitea was down when a reviewer got assigned). Idempotent: running
// it twice changes nothing the second time.
//
// It only ADDS access. Removing people (e.g. a dismissed reviewer) is deliberately not automatic:
// a collaborator added by hand in Gitea would be silently removed too.

const { GiteaApiError } = require('./giteaApi');

async function syncRepoAccess({ rows, giteaApi, adminLogin, logger = console }) {
  const summary = { repos: 0, madePrivate: 0, grants: 0, missing: 0, failed: 0 };
  const isAdmin = (login) => adminLogin && login.toLowerCase() === adminLogin.toLowerCase();

  for (const row of rows) {
    const [owner, name] = row.repo_full_name.split('/');
    summary.repos += 1;
    try {
      const repo = await giteaApi.getRepo(owner, name);
      if (!repo) {
        summary.missing += 1;
        logger.warn(`${row.repo_full_name}: not found in Gitea, skipped`);
        continue;
      }
      if (!repo.private) {
        await giteaApi.editRepo(owner, name, { private: true });
        summary.madePrivate += 1;
        logger.log(`${row.repo_full_name}: made private`);
      }
      // The student first, with write: if they were ever (wrongly) given read, this restores write.
      if (row.student_login) await giteaApi.addCollaborator(owner, name, row.student_login, 'write');
      for (const login of row.reviewer_logins ?? []) {
        // Never downgrade the student: a reviewer is never the author, but be defensive.
        if (isAdmin(login) || login.toLowerCase() === row.student_login?.toLowerCase()) continue;
        await giteaApi.addCollaborator(owner, name, login, 'read');
        summary.grants += 1;
      }
    } catch (err) {
      summary.failed += 1;
      const why = err instanceof GiteaApiError ? `Gitea ${err.status}: ${err.message}` : err.message;
      logger.error(`${row.repo_full_name}: ${why}`);
    }
  }
  return summary;
}

module.exports = { syncRepoAccess };
