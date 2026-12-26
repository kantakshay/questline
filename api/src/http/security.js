const { SESSION_COOKIE, hashToken, parseCookies } = require('../auth/tokens');
const { sendError } = require('./respond');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// CORS: only the Questline frontend may call the API from a browser, with cookies.
// Any other site's JavaScript gets no Access-Control-Allow-Origin header, so the browser
// refuses to hand it the response.
function cors(allowedOrigin) {
  return (req, res, next) => {
    res.vary('Origin');
    const origin = req.get('Origin');
    const allowed = origin === allowedOrigin;
    if (allowed) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS') {
      if (allowed) {
        res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE');
        res.set('Access-Control-Allow-Headers', 'Content-Type');
        res.set('Access-Control-Max-Age', '600');
      }
      return res.status(204).end();
    }
    return next();
  };
}

// CSRF defence: a request that changes something must come from the Questline frontend.
// Browsers always send Origin on cross-site requests and can't let a page fake it.
// (SameSite=Lax cookies are the first layer; this covers sibling subdomains too.)
//
// Requests authenticated with `Authorization: Bearer` (the CLI) are exempt: CSRF works by
// abusing cookies the browser attaches automatically, and a browser never attaches an
// Authorization header on its own. loadSession then ignores cookies on such requests, so
// "bearer header + victim's cookie" can't sneak past this check.
function requireSameOrigin(allowedOrigin) {
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (bearerToken(req) !== null) return next();
    if (req.get('Origin') !== allowedOrigin) {
      return sendError(res, 403, 'cross-origin request blocked');
    }
    return next();
  };
}

// "Authorization: Bearer xyz" → "xyz"; no Bearer header → null.
function bearerToken(req) {
  const header = req.get('Authorization');
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : '';
}

// Works out who is calling and sets req.user (or null) + req.authMethod. Never rejects by itself.
//   - Bearer token (CLI, M10): only the token counts; cookies are ignored.
//   - Otherwise the ql_session cookie (the website).
function loadSession(userStore) {
  return async (req, res, next) => {
    req.user = null;
    req.authMethod = null;
    const bearer = bearerToken(req);
    if (bearer !== null) {
      if (bearer.startsWith('ql_pat_') && userStore.findApiTokenUser) {
        req.user = await userStore.findApiTokenUser(hashToken(bearer));
        if (req.user) req.authMethod = 'token';
      }
      return next();
    }
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      req.sessionIdHash = hashToken(token);
      req.user = await userStore.findSessionUser(req.sessionIdHash);
      if (req.user) req.authMethod = 'session';
    }
    return next();
  };
}

function requireAuth(req, res, next) {
  if (!req.user) return sendError(res, 401, 'sign in required');
  return next();
}

// Security headers for a JSON API (what the "helmet" package would set, written out so each
// one is visible). None of our responses are HTML, so the strictest settings are safe.
function securityHeaders({ isProduction }) {
  return (req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff'); // don't guess types: JSON stays JSON
    res.set('X-Frame-Options', 'DENY'); // never inside an <iframe> (clickjacking)
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Cross-Origin-Resource-Policy', 'same-site');
    // Even if some response were rendered as a page, it could load and run nothing.
    res.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    // HTTPS only from now on, for a year. Only in production: localhost is plain HTTP.
    if (isProduction) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

// Fixed-window rate limiter, in memory: at most `limit` requests per `windowMs` per client IP.
// Enough for one API instance (Railway v1). With several instances, move the counters to a
// shared store (e.g. Redis), or each instance would allow `limit` on its own.
// req.ip is only the real client when `trust proxy` is set correctly (config.trustProxy).
function rateLimit({ windowMs, limit, now = Date.now }) {
  const hits = new Map(); // ip -> { count, resetAt }
  return (req, res, next) => {
    const time = now();
    const key = req.ip ?? 'unknown';
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= time) {
      entry = { count: 0, resetAt: time + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    // Forget expired windows now and then so the map can't grow forever.
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.resetAt <= time) hits.delete(k);
    }
    res.set('RateLimit-Limit', String(limit));
    res.set('RateLimit-Remaining', String(Math.max(0, limit - entry.count)));
    if (entry.count > limit) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - time) / 1000)));
      return sendError(res, 429, 'too many requests; slow down, agent');
    }
    return next();
  };
}

// Authorization (what you may do), after authentication (who you are):
// 401 = "we don't know who you are, sign in", 403 = "we know you, and the answer is no".
// The role comes from our own users table (re-derived from GITEA_ADMIN_LOGIN on every
// sign-in), never from anything the browser sends.
function requireAdmin(req, res, next) {
  if (!req.user) return sendError(res, 401, 'sign in required');
  if (req.user.role !== 'admin') return sendError(res, 403, 'mission control is for admins only');
  return next();
}

module.exports = {
  cors,
  requireSameOrigin,
  loadSession,
  requireAuth,
  requireAdmin,
  securityHeaders,
  rateLimit,
  bearerToken,
};
