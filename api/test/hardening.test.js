const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createApp } = require('../src/app');
const { rateLimit, securityHeaders, bearerToken } = require('../src/http/security');
const { installGracefulShutdown } = require('../src/http/shutdown');

const silentLogger = { error() {}, warn() {}, log() {} };

// Runs one middleware with a fake req/res and reports what happened.
function run(mw, req = {}) {
  const headers = {};
  let status = null;
  let body = null;
  let nextCalled = false;
  const res = {
    set(k, v) {
      headers[k] = v;
      return this;
    },
    status(code) {
      status = code;
      return this;
    },
    json(b) {
      body = b;
      return this;
    },
  };
  mw({ ip: '1.2.3.4', get: () => undefined, ...req }, res, () => {
    nextCalled = true;
  });
  return { headers, status, body, nextCalled };
}

// ---- rate limit ------------------------------------------------------------

test('rateLimit allows `limit` requests per window, then 429 with Retry-After', () => {
  let now = 1_000_000;
  const mw = rateLimit({ windowMs: 60_000, limit: 3, now: () => now });
  for (let i = 1; i <= 3; i += 1) {
    const r = run(mw);
    assert.equal(r.nextCalled, true, `request ${i}`);
    assert.equal(r.headers['RateLimit-Remaining'], String(3 - i));
  }
  const blocked = run(mw);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.nextCalled, false);
  assert.equal(blocked.headers['Retry-After'], '60');
  assert.deepEqual(blocked.body, { data: null, error: 'too many requests; slow down, agent' });

  now += 30_000;
  assert.equal(run(mw).headers['Retry-After'], '30');
  now += 30_001; // window over: counting starts again
  assert.equal(run(mw).nextCalled, true);
});

test('rateLimit counts each client IP separately', () => {
  const mw = rateLimit({ windowMs: 60_000, limit: 1 });
  assert.equal(run(mw, { ip: '10.0.0.1' }).nextCalled, true);
  assert.equal(run(mw, { ip: '10.0.0.1' }).status, 429);
  assert.equal(run(mw, { ip: '10.0.0.2' }).nextCalled, true);
});

test('/auth is rate limited in the real app; /api and webhooks are not', async (t) => {
  const app = createApp({
    config: { giteaWebhookSecret: 'x', frontendUrl: 'http://localhost:5173' },
    withTransaction: async () => {},
    makeStore: () => ({}),
    userStore: {
      async findSessionUser() {
        return null;
      },
    },
    questStore: {},
    giteaOAuth: { isConfigured: false },
    logger: silentLogger,
    authRateLimit: { windowMs: 60_000, limit: 2 },
  });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const statuses = [];
  for (let i = 0; i < 3; i += 1)
    statuses.push((await fetch(`${base}/auth/gitea/login`, { redirect: 'manual' })).status);
  assert.notEqual(statuses[0], 429);
  assert.notEqual(statuses[1], 429);
  assert.equal(statuses[2], 429);
  for (let i = 0; i < 4; i += 1) assert.equal((await fetch(`${base}/api/me`)).status, 401);
});

// ---- security headers --------------------------------------------------------

test('securityHeaders sets the strict JSON-API headers; HSTS only in production', () => {
  const dev = run(securityHeaders({ isProduction: false }));
  assert.equal(dev.nextCalled, true);
  assert.equal(dev.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(dev.headers['X-Frame-Options'], 'DENY');
  assert.equal(dev.headers['Referrer-Policy'], 'no-referrer');
  assert.match(dev.headers['Content-Security-Policy'], /default-src 'none'/);
  assert.equal(dev.headers['Strict-Transport-Security'], undefined, 'no HSTS on http://localhost');

  const prod = run(securityHeaders({ isProduction: true }));
  assert.match(prod.headers['Strict-Transport-Security'], /max-age=31536000/);
});

test('every response carries the headers, and Express does not announce itself', async (t) => {
  const app = createApp({
    config: { giteaWebhookSecret: 'x', frontendUrl: 'http://localhost:5173' },
    withTransaction: async () => {},
    makeStore: () => ({}),
    userStore: {},
    questStore: {},
    giteaOAuth: { isConfigured: false },
    logger: silentLogger,
  });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const res = await fetch(`http://127.0.0.1:${server.address().port}/health`);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('bearerToken parses "Bearer <token>" and nothing else', () => {
  const req = (h) => ({ get: (name) => (name === 'Authorization' ? h : undefined) });
  assert.equal(bearerToken(req('Bearer ql_pat_abc')), 'ql_pat_abc');
  assert.equal(bearerToken(req('bearer   ql_pat_abc  ')), 'ql_pat_abc');
  assert.equal(bearerToken(req(undefined)), null);
  assert.equal(bearerToken(req('Basic dXNlcjpwYXNz')), '');
  assert.equal(bearerToken(req('Bearer a b')), '');
});

// ---- graceful shutdown -------------------------------------------------------

function fakeProcess() {
  const proc = new EventEmitter();
  proc.exitCodes = [];
  proc.exit = (code) => proc.exitCodes.push(code);
  return proc;
}

test('SIGTERM: stop accepting, close idle sockets, wait for in-flight requests, close the pool, exit 0', async () => {
  const order = [];
  let finishClose;
  const server = {
    close(cb) {
      order.push('server.close');
      finishClose = cb;
    },
    closeIdleConnections() {
      order.push('closeIdle');
    },
  };
  const pool = {
    async end() {
      order.push('pool.end');
    },
  };
  const proc = fakeProcess();
  const shutdown = installGracefulShutdown({ server, pool, proc, logger: silentLogger });

  proc.emit('SIGTERM');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(order, ['server.close', 'closeIdle'], 'pool stays open while requests finish');

  finishClose(); // last in-flight request done
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(order, ['server.close', 'closeIdle', 'pool.end']);
  assert.deepEqual(proc.exitCodes, [0]);

  await shutdown('SIGTERM'); // a second signal is ignored
  assert.deepEqual(proc.exitCodes, [0]);
});

test('shutdown that hangs is forced to exit 1 after the timeout', async () => {
  const server = { close() {}, closeIdleConnections() {} }; // never finishes
  const proc = fakeProcess();
  installGracefulShutdown({
    server,
    pool: { end: async () => {} },
    proc,
    logger: silentLogger,
    timeoutMs: 20,
  });
  const keepAlive = setTimeout(() => {}, 1000); // the force timer is unref'd
  proc.emit('SIGINT');
  await new Promise((r) => setTimeout(r, 60));
  clearTimeout(keepAlive);
  assert.deepEqual(proc.exitCodes, [1]);
});

test('a pool error during shutdown exits 1', async () => {
  const proc = fakeProcess();
  installGracefulShutdown({
    server: { close: (cb) => cb(), closeIdleConnections() {} },
    pool: {
      async end() {
        throw new Error('pool stuck');
      },
    },
    proc,
    logger: silentLogger,
  });
  proc.emit('SIGTERM');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(proc.exitCodes, [1]);
});
