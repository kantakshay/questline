import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import * as api from './api/client';
import { loginErrorMessage } from './pages/Login';

vi.mock('./api/client', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getMe: vi.fn(),
    setExperienceLevel: vi.fn(),
    logout: vi.fn(),
    listQuests: vi.fn(),
    listAdminQuests: vi.fn(),
    listMyMissions: vi.fn(),
    getMyProgress: vi.fn(),
    listMyReviews: vi.fn(),
    listApiTokens: vi.fn(),
    listOpenPullRequests: vi.fn(),
  };
});

const PROGRESS = { questsDone: 1, questsTotal: 6, xp: 100, prsMerged: 1, reviewsGiven: 2, reviewsWaiting: 0 };

// Pages fetch their own data; give every fetch a harmless default answer.
beforeEach(() => {
  api.listMyMissions.mockResolvedValue([]);
  api.getMyProgress.mockResolvedValue(PROGRESS);
  api.listMyReviews.mockResolvedValue([]);
  api.listApiTokens.mockResolvedValue([]);
  api.listOpenPullRequests.mockResolvedValue([]);
});

// MemoryRouter = a router that keeps the URL in memory, so tests can start on any page.
const renderApp = (path = '/') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

const baseUser = {
  id: '1',
  username: 'ravi',
  displayName: 'Ravi',
  role: 'student',
  experienceLevel: 'junior',
  needsOnboarding: false,
};

describe('App sign-in flow', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));
  afterEach(() => cleanup());

  it('shows the sign-in screen with a link to the Gitea login when not signed in', async () => {
    api.getMe.mockRejectedValue(new api.ApiError(401, 'sign in required'));
    renderApp();
    const link = await screen.findByRole('link', { name: 'Sign in with Gitea' });
    expect(link.getAttribute('href')).toBe(api.GITEA_LOGIN_URL);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a friendly message for ?login_error and removes it from the URL', async () => {
    window.history.replaceState(null, '', '/?login_error=denied');
    api.getMe.mockRejectedValue(new api.ApiError(401, 'sign in required'));
    renderApp();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Sign-in was cancelled on Gitea. Ready when you are.',
    );
    expect(window.location.search).toBe('');
  });

  it('never shows raw error codes: unknown codes fall back to a generic message', () => {
    expect(loginErrorMessage('<script>alert(1)</script>')).toBe(loginErrorMessage('server'));
    expect(loginErrorMessage(null)).toBeNull();
  });

  it('shows a server-down message for errors other than 401', async () => {
    api.getMe.mockRejectedValue(new TypeError('Failed to fetch'));
    renderApp();
    expect(await screen.findByText(/Can't reach the Questline server/)).toBeTruthy();
  });

  it('asks a new user to pick a level, saves it, then shows the dashboard', async () => {
    api.getMe.mockResolvedValue({ ...baseUser, experienceLevel: null, needsOnboarding: true });
    api.setExperienceLevel.mockResolvedValue({ ...baseUser, experienceLevel: 'senior' });
    renderApp();

    const submit = await screen.findByRole('button', { name: 'Start my first mission' });
    expect(submit.disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /Senior/ }));
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(api.setExperienceLevel).toHaveBeenCalledWith('senior'));
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('keeps the user on onboarding and shows the error if saving fails', async () => {
    api.getMe.mockResolvedValue({ ...baseUser, experienceLevel: null, needsOnboarding: true });
    api.setExperienceLevel.mockRejectedValue(new api.ApiError(409, 'experience level is already set'));
    renderApp();

    fireEvent.click(await screen.findByRole('radio', { name: /Junior/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start my first mission' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'experience level is already set');
    expect(screen.getByRole('button', { name: 'Start my first mission' }).disabled).toBe(false);
  });

  it('shows the dashboard for an onboarded user and signs out back to the login screen', async () => {
    api.getMe.mockResolvedValue(baseUser);
    api.logout.mockResolvedValue(null);
    renderApp();

    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Sign in with Gitea' })).toBeTruthy();
    expect(api.logout).toHaveBeenCalledOnce();
  });

  it('still signs the user out locally if the logout request fails', async () => {
    api.getMe.mockResolvedValue(baseUser);
    api.logout.mockRejectedValue(new TypeError('Failed to fetch'));
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Sign in with Gitea' })).toBeTruthy();
  });
});

describe('App navigation', () => {
  afterEach(() => cleanup());

  it('opens the quest board from the sidebar, and both navs highlight the current page', async () => {
    api.getMe.mockResolvedValue(baseUser);
    api.listQuests.mockResolvedValue([
      {
        slug: 'first-contact',
        title: 'First Contact',
        track: 'backend',
        language: 'javascript',
        difficulty: 'beginner',
        xp: 100,
      },
    ]);
    renderApp('/');

    const sidebar = await screen.findByRole('complementary'); // <aside>
    const topNav = screen.getByRole('navigation'); // <nav>
    for (const region of [sidebar, topNav]) {
      expect(within(region).getByRole('link', { name: 'Dashboard' }).className).toContain('active');
      expect(within(region).getByRole('link', { name: 'Quest board' }).className).not.toContain('active');
    }

    fireEvent.click(within(sidebar).getByRole('link', { name: 'Quest board' }));

    expect(await screen.findByRole('heading', { name: 'Quest board' })).toBeTruthy();
    expect(await screen.findByText('First Contact')).toBeTruthy();
    for (const region of [sidebar, topNav]) {
      expect(within(region).getByRole('link', { name: 'Quest board' }).className).toContain('active');
      expect(within(region).getByRole('link', { name: 'Dashboard' }).className).not.toContain('active');
    }
    // Client-side navigation: the app did not reload, so "who am I?" was asked only once.
    expect(api.getMe).toHaveBeenCalledOnce();
  });

  it('top nav links are router links to real pages, including Reviews', async () => {
    api.getMe.mockResolvedValue(baseUser);
    renderApp('/');
    const topNav = await screen.findByRole('navigation');
    expect(within(topNav).getByRole('link', { name: 'Quest board' }).getAttribute('href')).toBe('/quests');
    expect(within(topNav).getByRole('link', { name: 'Reviews' }).getAttribute('href')).toBe('/reviews');
    expect(within(topNav).queryByText('soon')).toBeNull();
  });

  it('the sidebar shows real progress from the API, not sample numbers', async () => {
    api.getMe.mockResolvedValue(baseUser);
    renderApp('/');
    const sidebar = await screen.findByRole('complementary');
    expect(await within(sidebar).findByText('1 / 6')).toBeTruthy();
    expect(within(sidebar).getByText('100')).toBeTruthy(); // XP
  });

  it('the sidebar hides progress (instead of crashing) when it cannot load', async () => {
    api.getMe.mockResolvedValue(baseUser);
    api.getMyProgress.mockRejectedValue(new TypeError('Failed to fetch'));
    renderApp('/');
    const sidebar = await screen.findByRole('complementary');
    await waitFor(() => expect(api.getMyProgress).toHaveBeenCalled());
    expect(within(sidebar).queryByText('Your Progress')).toBeNull();
    expect(within(sidebar).getByRole('link', { name: 'Dashboard' })).toBeTruthy();
  });

  it('opens the Reviews and Settings pages from the sidebar', async () => {
    api.getMe.mockResolvedValue(baseUser);
    renderApp('/');
    const sidebar = await screen.findByRole('complementary');
    fireEvent.click(within(sidebar).getByRole('link', { name: 'Reviews' }));
    expect(await screen.findByRole('heading', { name: 'Reviews for you' })).toBeTruthy();
    fireEvent.click(within(sidebar).getByRole('link', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'CLI access tokens' })).toBeTruthy();
  });

  it('an admin can open the PR queue', async () => {
    api.getMe.mockResolvedValue({ ...baseUser, username: 'kant_akshay', role: 'admin' });
    renderApp('/');
    const sidebar = await screen.findByRole('complementary');
    fireEvent.click(within(sidebar).getByRole('link', { name: 'PR queue' }));
    expect(await screen.findByRole('heading', { name: 'PR queue' })).toBeTruthy();
    expect(api.listOpenPullRequests).toHaveBeenCalledOnce();
  });

  it('a student has no PR queue link, and /admin/prs is "Off the map"', async () => {
    api.getMe.mockResolvedValue(baseUser);
    renderApp('/admin/prs');
    expect(await screen.findByRole('heading', { name: 'Off the map' })).toBeTruthy();
    expect(within(screen.getByRole('complementary')).queryByRole('link', { name: 'PR queue' })).toBeNull();
    expect(api.listOpenPullRequests).not.toHaveBeenCalled();
  });

  it('loads the quest board directly from its URL', async () => {
    api.getMe.mockResolvedValue(baseUser);
    api.listQuests.mockResolvedValue([]);
    renderApp('/quests');
    expect(await screen.findByRole('heading', { name: 'Quest board' })).toBeTruthy();
  });

  it('shows a not-found page for unknown URLs, inside the app shell', async () => {
    api.getMe.mockResolvedValue(baseUser);
    renderApp('/no/such/page');
    expect(await screen.findByRole('heading', { name: 'Off the map' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('an admin sees "Mission control" in the sidebar and can open it', async () => {
    api.getMe.mockResolvedValue({ ...baseUser, username: 'kant_akshay', role: 'admin' });
    api.listAdminQuests.mockResolvedValue([]);
    renderApp('/');

    const sidebar = await screen.findByRole('complementary');
    fireEvent.click(within(sidebar).getByRole('link', { name: 'Mission control' }));
    expect(await screen.findByRole('heading', { name: 'Mission control' })).toBeTruthy();
    expect(within(sidebar).getByRole('link', { name: 'Mission control' }).className).toContain('active');
    expect(api.listAdminQuests).toHaveBeenCalledOnce();
  });

  it('a student has no "Mission control" link, and typing the admin URL shows "Off the map"', async () => {
    api.getMe.mockResolvedValue(baseUser); // role: student
    for (const path of ['/admin/quests', '/admin/quests/new', '/admin/quests/first-contact/edit']) {
      renderApp(path);
      expect(await screen.findByRole('heading', { name: 'Off the map' })).toBeTruthy();
      expect(within(screen.getByRole('complementary')).queryByRole('link', { name: 'Mission control' })).toBeNull();
      cleanup();
    }
    expect(api.listAdminQuests).not.toHaveBeenCalled();
  });

  it('never shows app pages to a signed-out visitor, whatever the URL', async () => {
    api.getMe.mockRejectedValue(new api.ApiError(401, 'sign in required'));
    renderApp('/quests');
    expect(await screen.findByRole('link', { name: 'Sign in with Gitea' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Quest board' })).toBeNull();
    expect(api.listQuests).not.toHaveBeenCalled();
  });
});
