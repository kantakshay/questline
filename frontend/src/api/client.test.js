import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_URL,
  ApiError,
  apiFetch,
  createQuest,
  getAdminQuest,
  GITEA_LOGIN_URL,
  getQuest,
  listAdminQuests,
  listQuests,
  updateQuest,
  startMission,
  listMyMissions,
  getMyProgress,
  listMyReviews,
  listApiTokens,
  createApiToken,
  revokeApiToken,
  listOpenPullRequests,
  mergePullRequest,
  syncPullRequest,
  getPullRequestForReview,
  listPrCommits,
  listPrFiles,
  listPrReviews,
  submitPrReview,
} from './client';

const jsonResponse = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('apiFetch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('always sends cookies and returns parsed JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { user: { id: '1' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiFetch('/api/me')).resolves.toEqual({ user: { id: '1' } });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/api/me`);
    expect(options.credentials).toBe('include');
    expect(options.body).toBeUndefined();
  });

  it('sends a JSON body with the right content type', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal('fetch', fetchMock);
    await apiFetch('/api/me', { method: 'PATCH', body: { experienceLevel: 'junior' } });
    const [, options] = fetchMock.mock.calls[0];
    expect(options.method).toBe('PATCH');
    expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(options.body)).toEqual({ experienceLevel: 'junior' });
  });

  it('returns null for 204 No Content', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(apiFetch('/auth/logout', { method: 'POST' })).resolves.toBeNull();
  });

  it('throws ApiError with the status and server message on failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(401, { error: 'sign in required' })));
    const err = await apiFetch('/api/me').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(401);
    expect(err.message).toBe('sign in required');
  });

  it('still throws a useful ApiError when the error body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>oops</html>', { status: 502 })));
    const err = await apiFetch('/api/me').catch((e) => e);
    expect(err.status).toBe(502);
    expect(err.message).toBe('Request failed (502)');
  });

  it('points the sign-in link at the backend Gitea login route', () => {
    expect(GITEA_LOGIN_URL).toBe(`${API_URL}/auth/gitea/login`);
  });
});

describe('quest client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('listQuests unwraps the { data, error } envelope', async () => {
    const quests = [{ slug: 'first-contact' }];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, { data: quests, error: null })));
    expect(await listQuests()).toEqual(quests);
  });

  it('getQuest requests /api/quests/:slug and unwraps the data', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { slug: 'first-contact' }, error: null }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await getQuest('first-contact')).toEqual({ slug: 'first-contact' });
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/api/quests/first-contact`);
  });

  it('getQuest URL-encodes the slug so it cannot change the request path', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(400, { data: null, error: 'invalid quest slug' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getQuest('../me?x=1')).rejects.toMatchObject({ status: 400, message: 'invalid quest slug' });
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/api/quests/..%2Fme%3Fx%3D1`);
  });
});

describe('admin quest client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createQuest POSTs the quest as JSON to /api/admin/quests', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, { data: { slug: 'signal-boost' }, error: null }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await createQuest({ slug: 'signal-boost', title: 'Signal Boost' })).toEqual({ slug: 'signal-boost' });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/api/admin/quests`);
    expect(options.method).toBe('POST');
    expect(JSON.parse(options.body)).toEqual({ slug: 'signal-boost', title: 'Signal Boost' });
  });

  it('updateQuest PATCHes /api/admin/quests/:slug with an encoded slug', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { slug: 'x' }, error: null }));
    vi.stubGlobal('fetch', fetchMock);
    await updateQuest('../me', { xp: 5 });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/api/admin/quests/..%2Fme`);
    expect(options.method).toBe('PATCH');
    expect(JSON.parse(options.body)).toEqual({ xp: 5 });
  });

  it('listAdminQuests and getAdminQuest unwrap the data', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse(200, { data: 'payload', error: null })));
    vi.stubGlobal('fetch', fetchMock);
    expect(await listAdminQuests()).toBe('payload');
    expect(await getAdminQuest('first-contact')).toBe('payload');
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/api/admin/quests`);
    expect(fetchMock.mock.calls[1][0]).toBe(`${API_URL}/api/admin/quests/first-contact`);
  });

  it('a 409 from createQuest becomes an ApiError with the server message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(409, { data: null, error: 'a quest with the slug "x" already exists' })),
    );
    await expect(createQuest({ slug: 'x' })).rejects.toMatchObject({
      status: 409,
      message: 'a quest with the slug "x" already exists',
    });
  });
});

describe('mission, token and PR queue client', () => {
  afterEach(() => vi.unstubAllGlobals());

  const okFetch = (status = 200, data = 'payload') =>
    vi.fn().mockImplementation(() => Promise.resolve(jsonResponse(status, { data, error: null })));

  it('startMission POSTs to /api/quests/:slug/enroll with an encoded slug', async () => {
    const fetchMock = okFetch(201, { questSlug: 'first-contact' });
    vi.stubGlobal('fetch', fetchMock);
    expect(await startMission('first-contact')).toEqual({ questSlug: 'first-contact' });
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/api/quests/first-contact/enroll`);
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    await startMission('../admin');
    expect(fetchMock.mock.calls[1][0]).toBe(`${API_URL}/api/quests/..%2Fadmin/enroll`);
  });

  it('the /api/me readers hit the right URLs and unwrap the data', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    for (const fn of [listMyMissions, getMyProgress, listMyReviews, listApiTokens, listOpenPullRequests]) {
      expect(await fn()).toBe('payload');
    }
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      `${API_URL}/api/me/enrollments`,
      `${API_URL}/api/me/progress`,
      `${API_URL}/api/me/reviews`,
      `${API_URL}/api/me/tokens`,
      `${API_URL}/api/admin/prs`,
    ]);
  });

  it('createApiToken POSTs the name; revokeApiToken DELETEs an encoded id', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(201, { data: { id: 'a', token: 'ql_pat_x' }, error: null }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await createApiToken('laptop')).toEqual({ id: 'a', token: 'ql_pat_x' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: 'laptop' });
    expect(await revokeApiToken('../x')).toBeNull();
    expect(fetchMock.mock.calls[1][0]).toBe(`${API_URL}/api/me/tokens/..%2Fx`);
    expect(fetchMock.mock.calls[1][1].method).toBe('DELETE');
  });

  it('merge and sync address a PR by repo + number, encoding each part', async () => {
    const fetchMock = okFetch(200, { state: 'merged' });
    vi.stubGlobal('fetch', fetchMock);
    await mergePullRequest('questline-missions/agent-dossier-ravi', 3);
    await syncPullRequest('questline-missions/a.b_c-d', 3);
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/api/admin/prs/questline-missions/agent-dossier-ravi/3/merge`);
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    expect(fetchMock.mock.calls[1][0]).toBe(`${API_URL}/api/admin/prs/questline-missions/a.b_c-d/3/sync`);
  });

  it('PR review readers hit /api/prs/<owner>/<repo>/<number>/… with page + limit', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    const repo = 'questline-missions/agent-dossier-ravi';
    await getPullRequestForReview(repo, 2);
    await listPrCommits(repo, 2, { page: 3, limit: 10 });
    await listPrFiles(repo, 2);
    await listPrReviews(repo, 2);
    const base = `${API_URL}/api/prs/questline-missions/agent-dossier-ravi/2`;
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      base,
      `${base}/commits?page=3&limit=10`,
      `${base}/files?page=1&limit=50`,
      `${base}/reviews`,
    ]);
  });

  it('submitPrReview POSTs the review; hostile address parts are encoded', async () => {
    const fetchMock = okFetch(201, { id: 9 });
    vi.stubGlobal('fetch', fetchMock);
    const review = { event: 'APPROVE', body: 'Nice', comments: [] };
    expect(await submitPrReview('questline-missions/r', 1, review)).toEqual({ id: 9 });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/api/prs/questline-missions/r/1/reviews`);
    expect(options.method).toBe('POST');
    expect(JSON.parse(options.body)).toEqual(review);
  });

  it('a bad PR address is refused before any request: ".." could climb out of /api/prs', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    // Even percent-encoded, "%2E%2E" is a ".." segment to the URL parser.
    expect(new URL('http://x/api/prs/%2E%2E/%2E%2E/1').pathname).toBe('/1');
    for (const [repo, number] of [
      ['../..', 1],
      ['o/..', 1],
      ['./r', 1],
      ['o/.git', 1],
      ['o/a/b', 1],
      ['o', 1],
      ['o/a b', 1],
      ['o/r', '1?x=1'],
      ['o/r', 0],
      ['o/r', '1.5'],
    ]) {
      await expect(getPullRequestForReview(repo, number)).rejects.toMatchObject({ status: 400 });
      await expect(submitPrReview(repo, number, {})).rejects.toBeInstanceOf(ApiError);
    }
    await expect(mergePullRequest('../..', 1)).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a failed merge surfaces the server message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(409, { data: null, error: 'Gitea refused the merge' })),
    );
    await expect(mergePullRequest('o/r', 1)).rejects.toMatchObject({ status: 409, message: 'Gitea refused the merge' });
  });
});
