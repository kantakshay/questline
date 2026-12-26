import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';
import * as api from '../api/client';

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal()),
  listMyMissions: vi.fn(),
  getMyProgress: vi.fn(),
}));

const mission = (overrides) => ({
  questSlug: 'first-contact',
  questTitle: 'First Contact',
  track: 'frontend',
  difficulty: 'beginner',
  xp: 100,
  status: 'in_progress',
  repoFullName: 'questline-missions/first-contact-ravi',
  repoUrl: 'http://gitea/questline-missions/first-contact-ravi',
  cloneUrl: 'http://gitea/questline-missions/first-contact-ravi.git',
  pullRequest: null,
  ...overrides,
});

const MISSIONS = [
  mission(),
  mission({
    questSlug: 'signal-boost',
    questTitle: 'Signal Boost',
    status: 'in_review',
    pullRequest: { number: 2, url: 'http://gitea/pr/2', state: 'open', reviewStatus: 'awaiting_review' },
  }),
  mission({
    questSlug: 'done-deal',
    questTitle: 'Done Deal',
    status: 'merged',
    pullRequest: { number: 1, url: 'http://gitea/pr/1', state: 'merged', reviewStatus: 'approved' },
  }),
];

const PROGRESS = { questsDone: 1, questsTotal: 6, xp: 100, prsMerged: 1, reviewsGiven: 0, reviewsWaiting: 3 };

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <Dashboard username="Ravi" />
    </MemoryRouter>,
  );

describe('Dashboard', () => {
  afterEach(() => cleanup());

  it('shows real missions and stats from the API', async () => {
    api.listMyMissions.mockResolvedValue(MISSIONS);
    api.getMyProgress.mockResolvedValue(PROGRESS);
    renderDashboard();

    const active = await screen.findByRole('article', { name: 'First Contact' });
    // Active mission: the clone command is right there.
    expect(within(active).getByText(/git clone .*first-contact-ravi\.git/)).toBeTruthy();
    expect(within(active).getByRole('link', { name: 'Open repo →' }).getAttribute('href')).toContain(
      'first-contact-ravi',
    );

    const inReview = screen.getByRole('article', { name: 'Signal Boost' });
    expect(within(inReview).getByText('PR #2')).toBeTruthy();
    expect(within(inReview).getByRole('link', { name: 'Debrief →' }).getAttribute('href')).toBe(
      '/prs/questline-missions/first-contact-ravi/2',
    );
    expect(within(inReview).queryByText(/git clone/)).toBeNull();

    expect(screen.getByText('100 XP earned')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy(); // reviews waiting
  });

  it('filters missions by status', async () => {
    api.listMyMissions.mockResolvedValue(MISSIONS);
    api.getMyProgress.mockResolvedValue(PROGRESS);
    renderDashboard();
    await screen.findByRole('article', { name: 'First Contact' });

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Done' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['Done Deal']);

    fireEvent.click(screen.getByRole('button', { name: 'In Review' }));
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['Signal Boost']);
  });

  it('points a new agent at the quest board when they have no missions', async () => {
    api.listMyMissions.mockResolvedValue([]);
    api.getMyProgress.mockResolvedValue({ ...PROGRESS, questsDone: 0, xp: 0, reviewsWaiting: 0 });
    renderDashboard();
    const link = await screen.findByRole('link', { name: /Pick your first one/ });
    expect(link.getAttribute('href')).toBe('/quests');
  });

  it('shows an error with a working retry when loading fails', async () => {
    api.listMyMissions.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([]);
    api.getMyProgress.mockResolvedValue(PROGRESS);
    renderDashboard();
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /Pick your first one/ })).toBeTruthy();
    expect(api.listMyMissions).toHaveBeenCalledTimes(2);
  });
});
