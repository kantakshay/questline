// `npm run gitea:sync-access`: make every mission repo private and give each assigned reviewer
// read access (see src/gitea/syncRepoAccess.js). Idempotent: safe to re-run.
const config = require('../../config');
const { pool } = require('../pool');
const { makeAdminStore } = require('../adminStore');
const { createGiteaApi } = require('../../gitea/giteaApi');
const { syncRepoAccess } = require('../../gitea/syncRepoAccess');

async function main() {
  const giteaApi = createGiteaApi({
    baseUrl: config.giteaBaseUrl,
    token: config.giteaApiToken,
    timeoutMs: 30_000,
  });
  if (!giteaApi.isConfigured) throw new Error('Set GITEA_ADMIN_TOKEN in api/.env first');
  const rows = await makeAdminStore(pool).listMissionRepoAccess();
  const summary = await syncRepoAccess({ rows, giteaApi, adminLogin: config.giteaAdminLogin });
  console.log(
    `${summary.repos} repo(s): ${summary.madePrivate} made private, ${summary.grants} reviewer access(es) ensured,` +
      `${summary.missing} missing, ${summary.failed} failed`,
  );
  if (summary.failed) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error('Repo access sync failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
