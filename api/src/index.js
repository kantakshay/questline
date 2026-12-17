const config = require('./config');
const { pool, withTransaction } = require('./db/pool');
const { makeStore } = require('./db/store');
const { makeUserStore } = require('./db/userStore');
const { makeQuestStore } = require('./db/questStore');
const { createGiteaOAuth } = require('./auth/giteaOAuth');
const { createApp } = require('./app');
const { listen } = require('./http/listen');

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

const app = createApp({
  config,
  withTransaction,
  makeStore,
  userStore: makeUserStore(pool),
  questStore: makeQuestStore(pool),
  giteaOAuth,
});

listen(app, config.port).then(
  () => {
    console.log(`API listening on port ${config.port}`);
  },
  (err) => {
    const hint = err.code === 'EADDRINUSE' ? ' (another process is using this port; stop it first)' : '';
    console.error(`Could not start API on port ${config.port}: ${err.message}${hint}`);
    process.exit(1);
  },
);
