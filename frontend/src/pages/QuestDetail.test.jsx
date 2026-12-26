import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuestDetail from './QuestDetail';
import * as api from '../api/client';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getQuest: vi.fn(), startMission: vi.fn() };
});

const FIRST = {
  slug: 'first-contact',
  title: 'First Contact',
  track: 'backend',
  language: 'javascript',
  difficulty: 'beginner',
  xp: 100,
  briefing: 'Agent, decode the log.\n\nOBJECTIVES\n1. Run it.',
};
const RELAY = { ...FIRST, slug: 'relay-station', title: 'Relay Station', difficulty: 'intermediate', xp: 250 };
const MISSION = {
  questSlug: 'first-contact',
  status: 'in_progress',
  repoFullName: 'questline-missions/first-contact-ravi',
  repoUrl: 'http://gitea.test/questline-missions/first-contact-ravi',
  cloneUrl: 'http://gitea.test/questline-missions/first-contact-ravi.git',
  pullRequest: null,
};

// Renders the page the same way App does: as the element of the /quests/:slug route.
// The extra links let a test change the URL while the page stays mounted.
const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Link to="/quests/relay-station">go to relay</Link>
      <Routes>
        <Route path="/quests/:slug" element={<QuestDetail />} />
      </Routes>
    </MemoryRouter>,
  );

// A promise we resolve by hand, to control *when* a fake API answer arrives.
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('QuestDetail', () => {
  afterEach(() => cleanup());

  it('loads the quest named in the URL and shows its briefing with line breaks kept', async () => {
    api.getQuest.mockResolvedValue(FIRST);
    renderAt('/quests/first-contact');

    expect(screen.getByText('Decrypting mission briefing…')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'First Contact' })).toBeTruthy();
    expect(api.getQuest).toHaveBeenCalledWith('first-contact');

    const briefing = screen.getByRole('article');
    expect(briefing.textContent).toBe(FIRST.briefing); // \n line breaks preserved, shown via CSS pre-wrap
    expect(screen.getByText('100 XP')).toBeTruthy();
    expect(screen.getByText('Beginner')).toBeTruthy();
    expect(screen.getByText('Backend track')).toBeTruthy();
  });

  it('shows an enabled Start mission button when you have not started, and links back to the board', async () => {
    api.getQuest.mockResolvedValue({ ...FIRST, enrollment: null });
    renderAt('/quests/first-contact');

    const start = await screen.findByRole('button', { name: 'Start mission' });
    expect(start.disabled).toBe(false);
    expect(screen.getByRole('link', { name: /Quest board/ }).getAttribute('href')).toBe('/quests');
  });

  it('Start mission creates your repo and swaps the button for your clone command', async () => {
    api.getQuest.mockResolvedValue({ ...FIRST, enrollment: null });
    api.startMission.mockResolvedValue(MISSION);
    renderAt('/quests/first-contact');

    fireEvent.click(await screen.findByRole('button', { name: 'Start mission' }));
    expect(await screen.findByText(`git clone ${MISSION.cloneUrl}`)).toBeTruthy();
    expect(api.startMission).toHaveBeenCalledWith('first-contact');
    expect(screen.queryByRole('button', { name: 'Start mission' })).toBeNull();
    expect(screen.getByRole('link', { name: MISSION.repoFullName }).getAttribute('href')).toBe(MISSION.repoUrl);
  });

  it('while launching, the button is disabled so a double-click sends one request', async () => {
    api.getQuest.mockResolvedValue({ ...FIRST, enrollment: null });
    let finish;
    api.startMission.mockReturnValue(
      new Promise((r) => {
        finish = r;
      }),
    );
    renderAt('/quests/first-contact');
    const start = await screen.findByRole('button', { name: 'Start mission' });
    fireEvent.click(start);
    fireEvent.click(start);
    expect(screen.getByRole('button', { name: 'Launching…' }).disabled).toBe(true);
    expect(api.startMission).toHaveBeenCalledTimes(1);
    await act(async () => finish(MISSION));
  });

  it('a failed launch shows the server message and lets you try again', async () => {
    api.getQuest.mockResolvedValue({ ...FIRST, enrollment: null });
    api.startMission.mockRejectedValue(new api.ApiError(502, "mission control couldn't create your repo"));
    renderAt('/quests/first-contact');

    fireEvent.click(await screen.findByRole('button', { name: 'Start mission' }));
    expect((await screen.findByRole('alert')).textContent).toBe("mission control couldn't create your repo");
    expect(screen.getByRole('button', { name: 'Start mission' }).disabled).toBe(false);
  });

  it('an already-started mission shows status, clone command and the PR link instead of Start', async () => {
    api.getQuest.mockResolvedValue({
      ...FIRST,
      enrollment: {
        ...MISSION,
        status: 'changes_requested',
        pullRequest: { number: 2, url: 'http://gitea.test/pr/2', state: 'open', reviewStatus: 'changes_requested' },
      },
    });
    renderAt('/quests/first-contact');

    expect(await screen.findByText('Changes requested', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText(`git clone ${MISSION.cloneUrl}`)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Pull request #2' }).getAttribute('href')).toBe(
      '/prs/questline-missions/first-contact-ravi/2',
    );
    expect(screen.queryByRole('button', { name: 'Start mission' })).toBeNull();
  });

  it('shows "No such mission" for an unknown or unpublished quest (404)', async () => {
    api.getQuest.mockRejectedValue(new api.ApiError(404, 'quest not found'));
    renderAt('/quests/secret-draft');
    expect(await screen.findByRole('heading', { name: 'No such mission' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start mission' })).toBeNull();
  });

  it('treats a malformed slug (400) as a missing mission too', async () => {
    api.getQuest.mockRejectedValue(new api.ApiError(400, 'invalid quest slug'));
    renderAt('/quests/NOT_A_SLUG');
    expect(await screen.findByRole('heading', { name: 'No such mission' })).toBeTruthy();
  });

  it('shows a retryable error for other failures, without raw technical details', async () => {
    api.getQuest.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(FIRST);
    renderAt('/quests/first-contact');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain('Failed to fetch');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'First Contact' })).toBeTruthy();
    expect(api.getQuest).toHaveBeenCalledTimes(2);
  });

  it('fetches again when the slug in the URL changes', async () => {
    api.getQuest.mockImplementation(async (slug) => (slug === 'relay-station' ? RELAY : FIRST));
    renderAt('/quests/first-contact');
    expect(await screen.findByRole('heading', { name: 'First Contact' })).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'go to relay' }));
    expect(await screen.findByRole('heading', { name: 'Relay Station' })).toBeTruthy();
    expect(api.getQuest).toHaveBeenLastCalledWith('relay-station');
  });

  it('ignores a slow answer for the previous quest after the URL changed (race condition)', async () => {
    const slowFirst = deferred();
    api.getQuest.mockImplementation((slug) => (slug === 'first-contact' ? slowFirst.promise : Promise.resolve(RELAY)));
    renderAt('/quests/first-contact');

    // Leave before First Contact arrives.
    fireEvent.click(screen.getByRole('link', { name: 'go to relay' }));
    expect(await screen.findByRole('heading', { name: 'Relay Station' })).toBeTruthy();

    // Now the old, slow answer finally lands. It must NOT replace the page we're on.
    await act(async () => slowFirst.resolve(FIRST));
    expect(screen.getByRole('heading', { name: 'Relay Station' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'First Contact' })).toBeNull();
  });

  it('renders the briefing as text, never as HTML', async () => {
    api.getQuest.mockResolvedValue({ ...FIRST, briefing: '<img src=x onerror=alert(1)><script>alert(2)</script>' });
    renderAt('/quests/first-contact');
    const briefing = await screen.findByRole('article');
    expect(briefing.querySelector('img')).toBeNull();
    expect(briefing.querySelector('script')).toBeNull();
    expect(briefing.textContent).toContain('<img src=x');
  });
});
