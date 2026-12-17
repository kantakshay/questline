import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuestBoard from './QuestBoard';
import * as api from '../api/client';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, listQuests: vi.fn() };
});

const quest = (slug, title, track, extra = {}) => ({
  slug,
  title,
  track,
  language: 'javascript',
  difficulty: 'beginner',
  xp: 100,
  ...extra,
});

const QUESTS = [
  quest('agent-dossier', 'Agent Dossier', 'frontend'),
  quest('first-contact', 'First Contact', 'backend'),
  quest('relay-station', 'Relay Station', 'backend', { difficulty: 'intermediate', xp: 250 }),
];

const cardTitles = (container) =>
  within(container)
    .getAllByRole('link')
    .map((a) => a.querySelector('.quest-board-card-title').textContent);

const renderBoard = () =>
  render(
    <MemoryRouter>
      <QuestBoard />
    </MemoryRouter>,
  );

describe('QuestBoard', () => {
  afterEach(() => cleanup());

  it('shows a loading message, then one card per quest linking to its briefing', async () => {
    api.listQuests.mockResolvedValue(QUESTS);
    renderBoard();

    expect(screen.getByText('Loading missions…')).toBeTruthy();
    const first = await screen.findByRole('link', { name: /First Contact/ });
    expect(first.getAttribute('href')).toBe('/quests/first-contact');
    expect(screen.getByRole('link', { name: /Relay Station/ }).getAttribute('href')).toBe('/quests/relay-station');

    expect(first.textContent).toContain('Beginner');
    expect(first.textContent).toContain('100 XP');
    expect(screen.queryByText('Loading missions…')).toBeNull();
  });

  it('shows a Frontend track section first, then a Backend track section, each with its own missions', async () => {
    api.listQuests.mockResolvedValue(QUESTS);
    renderBoard();

    const frontend = await screen.findByRole('region', { name: 'Frontend track' });
    const backend = screen.getByRole('region', { name: 'Backend track' });
    expect(cardTitles(frontend)).toEqual(['Agent Dossier']);
    expect(cardTitles(backend)).toEqual(['First Contact', 'Relay Station']);

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Frontend track', 'Backend track']);
  });

  it('keeps the order the API sends inside a track (the admin decides it)', async () => {
    api.listQuests.mockResolvedValue([...QUESTS].reverse());
    renderBoard();
    const backend = await screen.findByRole('region', { name: 'Backend track' });
    expect(cardTitles(backend)).toEqual(['Relay Station', 'First Contact']);
    // ...but sections stay frontend-first even when the API lists backend first.
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Frontend track', 'Backend track']);
  });

  it('hides a track section that has no missions', async () => {
    api.listQuests.mockResolvedValue([quest('first-contact', 'First Contact', 'backend')]);
    renderBoard();
    expect(await screen.findByRole('region', { name: 'Backend track' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Frontend track' })).toBeNull();
  });

  it('shows a friendly message when there are no missions yet', async () => {
    api.listQuests.mockResolvedValue([]);
    renderBoard();
    expect(await screen.findByText(/No missions are open yet/)).toBeTruthy();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('shows an error with a retry button when loading fails, and retrying recovers', async () => {
    api.listQuests.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(QUESTS);
    renderBoard();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("couldn't be loaded");
    expect(alert.textContent).not.toContain('Failed to fetch'); // no raw technical errors for students

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /First Contact/ })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.listQuests).toHaveBeenCalledTimes(2);
  });

  it('renders quest text as text, never as HTML', async () => {
    api.listQuests.mockResolvedValue([{ ...QUESTS[0], title: '<img src=x onerror=alert(1)>' }]);
    renderBoard();
    const card = await screen.findByRole('link', { name: /img src=x/ });
    expect(card.querySelector('img')).toBeNull();
  });
});
