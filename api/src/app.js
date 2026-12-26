const express = require('express');
const { createGiteaWebhookRouter } = require('./webhooks/giteaRouter');
const { createAuthRouter } = require('./auth/authRouter');
const { createApiRouter } = require('./api/apiRouter');
const { cors, securityHeaders, rateLimit } = require('./http/security');
const { createReconciler } = require('./webhooks/reconcile');

// Dependencies are injected so tests can run the app without Postgres or Gitea.
function createApp({
  config,
  withTransaction,
  makeStore,
  userStore,
  questStore,
  missionStore = null,
  adminStore = null,
  giteaApi = null,
  giteaOAuth,
  logger = console,
  authRateLimit = { windowMs: 15 * 60 * 1000, limit: 60 },
}) {
  const app = express();
  app.disable('x-powered-by');
  // Behind Railway's proxy the TCP peer is the proxy, not the student. With trust proxy = 1,
  // Express reads the real client IP from X-Forwarded-For (only the hop the proxy added).
  app.set('trust proxy', config.trustProxy ?? 0);
  app.use(securityHeaders({ isProduction: Boolean(config.isProduction) }));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  // Mounted before any JSON parser: signature checks need the raw body.
  // No CORS here: Gitea is a server, not a browser.
  app.use(
    '/webhooks/gitea',
    createGiteaWebhookRouter({
      secret: config.giteaWebhookSecret,
      adminLogin: config.giteaAdminLogin,
      withTransaction,
      makeStore,
      giteaApi,
      logger,
    }),
  );

  // Browser-facing routes: CORS for the Questline frontend only.
  // Sign-in is rate limited per IP: it's the endpoint attackers hammer, and each callback
  // costs us a round trip to Gitea.
  app.use(
    '/auth',
    rateLimit(authRateLimit),
    cors(config.frontendUrl),
    createAuthRouter({ config, userStore, giteaOAuth, logger }),
  );
  const reconcilePullRequest = createReconciler({
    withTransaction,
    makeStore,
    giteaApi,
    adminLogin: config.giteaAdminLogin,
    logger,
  });
  app.use(
    '/api',
    cors(config.frontendUrl),
    createApiRouter({
      config,
      userStore,
      questStore,
      missionStore,
      adminStore,
      giteaApi,
      reconcilePullRequest,
      logger,
    }),
  );

  // JSON errors instead of Express's HTML page; no stack traces or internals to the client.
  app.use((err, req, res, _next) => {
    const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) logger.error('Unhandled error:', err);
    res.status(status).json({ data: null, error: status === 500 ? 'internal server error' : 'bad request' });
  });

  return app;
}

module.exports = { createApp };
