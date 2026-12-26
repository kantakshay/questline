const test = require('node:test');
const assert = require('node:assert/strict');
const { createGiteaApi, GiteaApiError } = require('../src/gitea/giteaApi');

// Fake fetch: records calls and answers with whatever `respond` returns.
function fakeFetch(respond = () => new Response('{}', { status: 200 })) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({ url, options, body: options.body ? JSON.parse(options.body) : undefined });
    return respond(url, options);
  };
  return { impl, calls };
}

const api = (fetchImpl, extra = {}) =>
  createGiteaApi({ baseUrl: 'http://gitea.test', token: 'secret-token', fetchImpl, ...extra });

test('sends the token as "Authorization: token ..." to /api/v1 and parses JSON', async () => {
  const f = fakeFetch(() => new Response(JSON.stringify({ full_name: 'o/r' }), { status: 200 }));
  const repo = await api(f.impl).getRepo('o', 'r');
  assert.deepEqual(repo, { full_name: 'o/r' });
  assert.equal(f.calls[0].url, 'http://gitea.test/api/v1/repos/o/r');
  assert.equal(f.calls[0].options.headers.Authorization, 'token secret-token');
  assert.ok(f.calls[0].options.signal, 'every request has a timeout signal');
});

test('getRepo / getPullRequest return null on 404 instead of throwing', async () => {
  const f = fakeFetch(() => new Response('{"message":"not found"}', { status: 404 }));
  assert.equal(await api(f.impl).getRepo('o', 'r'), null);
  assert.equal(await api(f.impl).getPullRequest('o', 'r', 1), null);
});

test('non-2xx answers become GiteaApiError with the status', async () => {
  const f = fakeFetch(() => new Response('{"message":"repo exists"}', { status: 409 }));
  const err = await api(f.impl)
    .generateFromTemplate({ templateOwner: 't', templateName: 'x', owner: 'o', name: 'n' })
    .catch((e) => e);
  assert.ok(err instanceof GiteaApiError);
  assert.equal(err.status, 409);
  assert.match(err.message, /repo exists/);
});

test('a network failure or timeout is GiteaApiError with status 0 (no HTTP answer)', async () => {
  const down = api(async () => {
    throw new TypeError('fetch failed');
  });
  assert.equal((await down.getRepo('o', 'r').catch((e) => e)).status, 0);

  const slow = api(
    (url, { signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    { timeoutMs: 20 },
  );
  // AbortSignal.timeout's timer is unref'd (it doesn't keep Node alive by itself). A real
  // fetch holds a socket open; this fake doesn't, so hold the event loop open by hand.
  const keepAlive = setTimeout(() => {}, 1000);
  const err = await slow.getRepo('o', 'r').catch((e) => e);
  clearTimeout(keepAlive);
  assert.equal(err.status, 0);
  assert.match(err.message, /timed out after 20ms/);
  assert.equal(err.timedOut, true, 'a timeout is marked: the outcome is unknown, not failed');
  // A plain network error is a real failure: nothing reached Gitea.
  assert.equal((await down.getRepo('o', 'r').catch((e) => e)).timedOut, false);
});

test('creating a review waits longer than a read (WRITE_TIMEOUT_MS), and a timeout there is marked', async () => {
  const { WRITE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS } = require('../src/gitea/giteaApi');
  assert.ok(WRITE_TIMEOUT_MS > DEFAULT_TIMEOUT_MS);
  // Record the timeout each call is given, by spying on AbortSignal.timeout.
  const original = AbortSignal.timeout;
  const asked = [];
  AbortSignal.timeout = (ms) => {
    asked.push(ms);
    return original.call(AbortSignal, ms);
  };
  try {
    const f = fakeFetch(() => new Response('{"id":1}', { status: 200 }));
    const gitea = api(f.impl);
    await gitea.getRepo('o', 'r');
    await gitea.createPullReview(
      'o',
      'r',
      1,
      { event: 'COMMENT', body: '', comments: [] },
      { sudo: 'priya' },
    );
    assert.deepEqual(asked, [DEFAULT_TIMEOUT_MS, WRITE_TIMEOUT_MS]);
  } finally {
    AbortSignal.timeout = original;
  }

  const slow = api(
    (url, { signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    { timeoutMs: 20 },
  );
  // A test-sized timeoutMs keeps the write's floor at WRITE_TIMEOUT_MS, so abort it by hand instead.
  const controller = new AbortController();
  AbortSignal.timeout = () => controller.signal;
  try {
    const pending = slow
      .createPullReview('o', 'r', 1, { event: 'COMMENT', body: '' }, { sudo: 'priya' })
      .catch((e) => e);
    controller.abort(new DOMException('timed out', 'TimeoutError'));
    const err = await pending;
    assert.equal(err.status, 0);
    assert.equal(err.timedOut, true);
  } finally {
    AbortSignal.timeout = original;
  }
});

test('without a token every call fails fast and nothing is sent', async () => {
  const f = fakeFetch();
  const gitea = createGiteaApi({ baseUrl: 'http://gitea.test', token: '', fetchImpl: f.impl });
  assert.equal(gitea.isConfigured, false);
  await assert.rejects(() => gitea.getRepo('o', 'r'), /not configured/);
  assert.equal(f.calls.length, 0);
});

test('path segments are URL-encoded, so a name cannot change the API path', async () => {
  const f = fakeFetch(() => new Response('null', { status: 200 }));
  await api(f.impl).addCollaborator('org', 'repo', '../admin', 'write');
  assert.equal(f.calls[0].url, 'http://gitea.test/api/v1/repos/org/repo/collaborators/..%2Fadmin');
  assert.deepEqual(f.calls[0].body, { permission: 'write' });
});

test('generateFromTemplate copies git content into a PRIVATE repo', async () => {
  const f = fakeFetch(() => new Response('{"full_name":"m/n"}', { status: 201 }));
  await api(f.impl).generateFromTemplate({ templateOwner: 't', templateName: 'x', owner: 'm', name: 'n' });
  assert.equal(f.calls[0].url, 'http://gitea.test/api/v1/repos/t/x/generate');
  assert.equal(f.calls[0].options.method, 'POST');
  assert.equal(f.calls[0].body.git_content, true);
  assert.equal(f.calls[0].body.private, true, 'mission repos are never public');
  assert.equal(f.calls[0].body.owner, 'm');
});

test('protectMainBranch blocks direct pushes and lets only the admin merge', async () => {
  const f = fakeFetch();
  await api(f.impl).protectMainBranch('m', 'n', 'kant_akshay');
  assert.deepEqual(f.calls[0].body, {
    rule_name: 'main',
    enable_push: false,
    enable_merge_whitelist: true,
    merge_whitelist_usernames: ['kant_akshay'],
  });
});

test('putFile creates with POST, replaces with PUT (+ sha), and base64-encodes content', async () => {
  const f = fakeFetch();
  const gitea = api(f.impl);
  await gitea.putFile('o', 'r', 'src/index.js', { content: 'hi', message: 'add' });
  await gitea.putFile('o', 'r', 'README.md', { content: 'hi', message: 'update', sha: 'abc' });
  assert.equal(f.calls[0].options.method, 'POST');
  assert.equal(f.calls[0].url, 'http://gitea.test/api/v1/repos/o/r/contents/src/index.js');
  assert.equal(Buffer.from(f.calls[0].body.content, 'base64').toString(), 'hi');
  assert.equal(f.calls[1].options.method, 'PUT');
  assert.equal(f.calls[1].body.sha, 'abc');
});

test('sudo: sends "Sudo: <login>" so Gitea acts as that user; no header without it', async () => {
  const f = fakeFetch(() => new Response('[]', { status: 200 }));
  const gitea = api(f.impl);
  await gitea.listPullReviews('o', 'r', 1, { sudo: 'ravi' });
  await gitea.getPullRequest('o', 'r', 1);
  assert.equal(f.calls[0].options.headers.Sudo, 'ravi');
  assert.equal(f.calls[0].url, 'http://gitea.test/api/v1/repos/o/r/pulls/1/reviews?page=1&limit=50');
  assert.equal('Sudo' in f.calls[1].options.headers, false);
});

test('sudo: an empty or non-string login is refused before anything is sent', async () => {
  const f = fakeFetch();
  for (const sudo of ['', null, 42]) {
    await assert.rejects(() => api(f.impl).getPullRequest('o', 'r', 1, { sudo }), /sudo needs a Gitea login/);
  }
  assert.equal(f.calls.length, 0);
});

test('getPullDiff reads the .diff as text', async () => {
  const f = fakeFetch(() => new Response('diff --git a/x b/x\n', { status: 200 }));
  const text = await api(f.impl).getPullDiff('o', 'r', 2, { sudo: 'ravi' });
  assert.equal(text, 'diff --git a/x b/x\n');
  assert.equal(f.calls[0].url, 'http://gitea.test/api/v1/repos/o/r/pulls/2.diff');
  assert.equal(f.calls[0].options.headers.Accept, 'text/plain');
});

test('getPullDiff stops reading past maxBytes → 413, even without a Content-Length', async () => {
  let pulled = 0;
  // An endless stream: proves we stop early instead of buffering everything.
  const endless = new ReadableStream({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new Uint8Array(1024).fill(97));
    },
  });
  const f = fakeFetch(() => new Response(endless, { status: 200 }));
  const err = await api(f.impl)
    .getPullDiff('o', 'r', 2, { maxBytes: 10 * 1024 })
    .catch((e) => e);
  assert.ok(err instanceof GiteaApiError);
  assert.equal(err.status, 413);
  assert.ok(pulled <= 12, `read only about maxBytes, pulled ${pulled} chunks`);

  const declared = fakeFetch(
    () => new Response('x', { status: 200, headers: { 'Content-Length': String(5 * 1024 * 1024) } }),
  );
  assert.equal(
    (
      await api(declared.impl)
        .getPullDiff('o', 'r', 2)
        .catch((e) => e)
    ).status,
    413,
  );
});

test('createPullReview maps inline comments to new_position and sends the event', async () => {
  const f = fakeFetch(() => new Response('{"id":3,"state":"APPROVED"}', { status: 200 }));
  const review = await api(f.impl).createPullReview(
    'o',
    'r',
    1,
    { event: 'APPROVED', body: 'Nice', comments: [{ path: 'a.js', line: 4, body: 'here' }] },
    { sudo: 'priya' },
  );
  assert.equal(review.id, 3);
  assert.equal(f.calls[0].options.method, 'POST');
  assert.equal(f.calls[0].options.headers.Sudo, 'priya');
  assert.deepEqual(f.calls[0].body, {
    event: 'APPROVED',
    body: 'Nice',
    comments: [{ path: 'a.js', body: 'here', new_position: 4, old_position: 0 }],
  });
});

test('createPullReview: a comment on removed code goes to old_position (a reply in that thread)', async () => {
  const f = fakeFetch(() => new Response('{"id":4}', { status: 200 }));
  await api(f.impl).createPullReview(
    'o',
    'r',
    1,
    { event: 'COMMENT', body: '', comments: [{ path: 'a.js', oldLine: 7, body: 'Why remove this?' }] },
    { sudo: 'ravi' },
  );
  assert.deepEqual(f.calls[0].body.comments, [
    { path: 'a.js', body: 'Why remove this?', new_position: 0, old_position: 7 },
  ]);
});

test('mergePullRequest asks for a merge commit and gets a longer timeout', async () => {
  const f = fakeFetch(() => new Response('', { status: 200 }));
  assert.equal(await api(f.impl).mergePullRequest('m', 'n', 3), null);
  assert.equal(f.calls[0].url, 'http://gitea.test/api/v1/repos/m/n/pulls/3/merge');
  assert.deepEqual(f.calls[0].body, { Do: 'merge', delete_branch_after_merge: false });
});
