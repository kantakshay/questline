import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_URL, ApiError, apiFetch, GITEA_LOGIN_URL, getQuest, listQuests } from './client';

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
