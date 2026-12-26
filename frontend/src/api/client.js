// Single place the frontend talks to the Questline API.
// Cookies carry the session, so every request uses credentials: 'include'.

export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function apiFetch(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  return data;
}

// A plain link, not fetch: the browser must actually navigate to Gitea's consent page.
export const GITEA_LOGIN_URL = `${API_URL}/auth/gitea/login`;

export const getMe = () => apiFetch('/api/me').then((d) => d.user);
export const setExperienceLevel = (experienceLevel) =>
  apiFetch('/api/me', { method: 'PATCH', body: { experienceLevel } }).then((d) => d.user);
export const logout = () => apiFetch('/auth/logout', { method: 'POST' });

// Quest routes use the { data, error } envelope: return just the data.
export const listQuests = () => apiFetch('/api/quests').then((d) => d.data);
export const getQuest = (slug) => apiFetch(`/api/quests/${encodeURIComponent(slug)}`).then((d) => d.data);

// Mission control (admins only; the API answers 403 to anyone else).
const adminQuestPath = (slug) => `/api/admin/quests/${encodeURIComponent(slug)}`;
export const listAdminQuests = () => apiFetch('/api/admin/quests').then((d) => d.data);
export const getAdminQuest = (slug) => apiFetch(adminQuestPath(slug)).then((d) => d.data);
export const createQuest = (quest) =>
  apiFetch('/api/admin/quests', { method: 'POST', body: quest }).then((d) => d.data);
export const updateQuest = (slug, changes) =>
  apiFetch(adminQuestPath(slug), { method: 'PATCH', body: changes }).then((d) => d.data);

// Missions (M3–M6): start a mission, your missions, progress and review assignments.
export const startMission = (slug) =>
  apiFetch(`/api/quests/${encodeURIComponent(slug)}/enroll`, { method: 'POST' }).then((d) => d.data);
export const listMyMissions = () => apiFetch('/api/me/enrollments').then((d) => d.data);
export const getMyProgress = () => apiFetch('/api/me/progress').then((d) => d.data);
export const listMyReviews = () => apiFetch('/api/me/reviews').then((d) => d.data);

// CLI tokens (M10). The plain token is only in createApiToken's answer, once.
export const listApiTokens = () => apiFetch('/api/me/tokens').then((d) => d.data);
export const createApiToken = (name) =>
  apiFetch('/api/me/tokens', { method: 'POST', body: { name } }).then((d) => d.data);
export const revokeApiToken = (id) => apiFetch(`/api/me/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });

// A PR's address is its repo + number, e.g. "questline-missions/x" + 1. The parts come from the
// page URL, so check them BEFORE building a request path: encoding isn't enough, because URL
// parsing turns ".." and even "%2E%2E" into "go up one folder" ("/api/prs/../x" → "/api/x").
// Same rule as the API (api/src/api/prSchemas.js): no part may start with a dot.
const REPO_PART = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/;
const prAddress = (repoFullName, number) => {
  const [owner, repo, ...extra] = String(repoFullName).split('/');
  const n = String(number);
  if (extra.length || !REPO_PART.test(owner) || !REPO_PART.test(repo ?? '') || !/^[1-9]\d{0,6}$/.test(n)) {
    throw new ApiError(400, 'invalid pull request address');
  }
  return `${owner}/${repo}/${n}`;
};

// Admin PR queue (M7).
const prPath = (repoFullName, number) => `/api/admin/prs/${prAddress(repoFullName, number)}`;
export const listOpenPullRequests = () => apiFetch('/api/admin/prs').then((d) => d.data);
// async: a bad address (prAddress throws) becomes a rejected promise, like any other API error.
export const mergePullRequest = async (repoFullName, number) =>
  (await apiFetch(`${prPath(repoFullName, number)}/merge`, { method: 'POST' })).data;
export const syncPullRequest = async (repoFullName, number) =>
  (await apiFetch(`${prPath(repoFullName, number)}/sync`, { method: 'POST' })).data;

// Code review (M11): the PR's author, its assigned reviewers and admins. Gitea data via the API.
const reviewPath = (repoFullName, number) => `/api/prs/${prAddress(repoFullName, number)}`;
const pageQuery = (page, limit) => `?page=${encodeURIComponent(page)}&limit=${encodeURIComponent(limit)}`;
export const getPullRequestForReview = async (repoFullName, number) =>
  (await apiFetch(reviewPath(repoFullName, number))).data;
export const listPrCommits = async (repoFullName, number, { page = 1, limit = 30 } = {}) =>
  (await apiFetch(`${reviewPath(repoFullName, number)}/commits${pageQuery(page, limit)}`)).data;
export const listPrFiles = async (repoFullName, number, { page = 1, limit = 50 } = {}) =>
  (await apiFetch(`${reviewPath(repoFullName, number)}/files${pageQuery(page, limit)}`)).data;
export const listPrReviews = async (repoFullName, number) =>
  (await apiFetch(`${reviewPath(repoFullName, number)}/reviews`)).data;
export const submitPrReview = async (repoFullName, number, review) =>
  (await apiFetch(`${reviewPath(repoFullName, number)}/reviews`, { method: 'POST', body: review })).data;
