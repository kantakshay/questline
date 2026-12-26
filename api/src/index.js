const config = require('./config');
const { pool, withTransaction } = require('./db/pool');
const { makeStore } = require('./db/store');
const { makeUserStore } = require('./db/userStore');
const { makeQuestStore } = require('./db/questStore');
const { makeMissionStore } = require('./db/missionStore');
const { makeAdminStore } = require('./db/adminStore');
const { createGiteaOAuth } = require('./auth/giteaOAuth');
const { createGiteaApi } = require('./gitea/giteaApi');
const { createApp } = require('./app');
const { listen } = require('./http/listen');
const { installGracefulShutdown } = require('./http/shutdown');

const giteaOAuth = createGiteaOAuth({
  baseUrl: config.giteaBaseUrl,
  clientId: config.giteaOAuthClientId,
  clientSecret: config.giteaOAuthClientSecret,
  redirectUri: config.giteaOAuthRedirectUrl,
});
if (!giteaOAuth.isConfigured) {
  console.warn(
    'Sign in with Gitea is not configured: set GITEA_OAUTH_CLIENT_ID and GITEA_OAUTH_CLIENT_SECRET',
  );
}

const giteaApi = createGiteaApi({ baseUrl: config.giteaBaseUrl, token: config.giteaApiToken });
if (!giteaApi.isConfigured) {
  console.warn('Gitea API is not configured: set GITEA_ADMIN_TOKEN (needed to start missions and merge PRs)');
}

const app = createApp({
  config,
  withTransaction,
  makeStore,
  userStore: makeUserStore(pool),
  questStore: makeQuestStore(pool),
  missionStore: makeMissionStore(pool),
  adminStore: makeAdminStore(pool),
  giteaApi,
  giteaOAuth,
});

listen(app, config.port).then(
  (server) => {
    console.log(`API listening on port ${config.port}`);
    installGracefulShutdown({ server, pool });
  },
  (err) => {
    const hint = err.code === 'EADDRINUSE' ? ' (another process is using this port; stop it first)' : '';
    console.error(`Could not start API on port ${config.port}: ${err.message}${hint}`);
    process.exit(1);
  },
);
