require('dotenv').config({ quiet: true });

const trimSlash = (url) => url.replace(/\/+$/, '');

const config = {
  port: Number(process.env.PORT) || 4000,

  databaseUrl: process.env.DATABASE_URL || 'postgres://questline:questline@localhost:5432/questline',
  // Neon: put sslmode=verify-full in DATABASE_URL (it overrides these two settings).
  // Hosts needing a custom CA (e.g. Aurora + RDS bundle): DATABASE_SSL=true + DATABASE_SSL_CA.
  databaseSsl: process.env.DATABASE_SSL === 'true',
  databaseSslCa: process.env.DATABASE_SSL_CA || null,

  giteaBaseUrl: trimSlash(process.env.GITEA_BASE_URL || 'http://localhost:3001'),
  giteaWebhookSecret: process.env.GITEA_WEBHOOK_SECRET || '',
  // Gitea login of the final approver. They get the admin role on sign-in,
  // and merges by anyone else are logged as a warning.
  giteaAdminLogin: process.env.GITEA_ADMIN_LOGIN || '',

  // Gitea REST API token of the admin/bot account. Questline uses it to create student
  // mission repos, post PR comments and merge PRs. Server-side only: never sent to browsers.
  giteaApiToken: process.env.GITEA_ADMIN_TOKEN || '',
  // Template repos live in one org, student mission repos in another (one org-level webhook
  // on the missions org covers every student repo).
  giteaTemplateOrg: process.env.GITEA_TEMPLATE_ORG || 'questline-templates',
  giteaMissionsOrg: process.env.GITEA_MISSIONS_ORG || 'questline-missions',
  // Where Gitea (inside Docker) can reach this API, used when bootstrapping the webhook.
  webhookTargetUrl: process.env.WEBHOOK_TARGET_URL || 'http://host.docker.internal:4000/webhooks/gitea',

  // Number of reverse proxies in front of the API (Railway: 1). Makes req.ip the real client IP,
  // which the rate limiter relies on. 0 = trust nothing (local dev).
  trustProxy: Number(process.env.TRUST_PROXY) || 0,
  isProduction: process.env.NODE_ENV === 'production',

  // Sign in with Gitea (an OAuth2 application registered in Gitea).
  giteaOAuthClientId: process.env.GITEA_OAUTH_CLIENT_ID || '',
  giteaOAuthClientSecret: process.env.GITEA_OAUTH_CLIENT_SECRET || '',
  giteaOAuthRedirectUrl: process.env.GITEA_OAUTH_REDIRECT_URL || 'http://localhost:4000/auth/gitea/callback',

  // The only browser origin allowed to call the API with cookies (CORS + CSRF origin check).
  frontendUrl: trimSlash(process.env.FRONTEND_URL || 'http://localhost:5173'),
  // Secure cookies need HTTPS; on by default in production, off for http://localhost.
  cookieSecure: process.env.COOKIE_SECURE
    ? process.env.COOKIE_SECURE === 'true'
    : process.env.NODE_ENV === 'production',
};

module.exports = config;
