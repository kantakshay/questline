import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuestEditor from './QuestEditor';
import * as api from '../../api/client';

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getAdminQuest: vi.fn(),
    createQuest: vi.fn(),
    updateQuest: vi.fn(),
  };
});

const EXISTING = {
  slug: 'first-contact',
  title: 'First Contact',
  track: 'backend',
  language: 'javascript',
  difficulty: 'beginner',
  xp: 100,
  templateRepo: 'questline-templates/first-contact',
  sortOrder: 110,
  isPublished: true,
  briefing: 'Agent, decode the signal log.',
};

// Same routes as App.jsx, plus a stand-in list page so we can see the redirect after saving.
const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/quests" element={<h1>Mission list</h1>} />
        <Route path="/admin/quests/new" element={<QuestEditor />} />
        <Route path="/admin/quests/:slug/edit" element={<QuestEditor />} />
      </Routes>
    </MemoryRouter>,
  );

const field = (name) => screen.getByLabelText(name);
const type = (name, value) => fireEvent.change(field(name), { target: { value } });

describe('QuestEditor: new mission', () => {
  afterEach(() => cleanup());

  it('suggests the slug and template repo from the title', () => {
    renderAt('/admin/quests/new');
    type('Title', 'Signal Boost!');
    expect(field('Slug').value).toBe('signal-boost');
    expect(field('Template repo').value).toBe('questline-templates/signal-boost');
  });

  it('stops overwriting the slug once the admin edits it by hand', () => {
    renderAt('/admin/quests/new');
    type('Slug', 'my-own-slug');
    type('Title', 'Something Else');
    expect(field('Slug').value).toBe('my-own-slug');
    expect(field('Template repo').value).toBe('questline-templates/my-own-slug');
  });

  it('creates the mission with numbers as numbers, then returns to the list', async () => {
    api.createQuest.mockResolvedValue({ ...EXISTING, slug: 'signal-boost' });
    renderAt('/admin/quests/new');

    type('Title', 'Signal Boost');
    fireEvent.change(field('Track'), { target: { value: 'backend' } });
    fireEvent.change(field('Difficulty'), {
      target: { value: 'intermediate' },
    });
    type('XP', '250');
    type('Board order', '140');
    type('Briefing', 'Agent, boost the signal.');
    fireEvent.click(screen.getByLabelText(/Live on the quest board/));
    fireEvent.click(screen.getByRole('button', { name: 'Create mission' }));

    expect(await screen.findByRole('heading', { name: 'Mission list' })).toBeTruthy();
    expect(api.createQuest).toHaveBeenCalledWith({
      slug: 'signal-boost',
      title: 'Signal Boost',
      track: 'backend',
      difficulty: 'intermediate',
      xp: 250,
      sortOrder: 140,
      templateRepo: 'questline-templates/signal-boost',
      isPublished: true,
      briefing: 'Agent, boost the signal.',
    });
  });

  it('starts as a draft (Live unchecked) by default', () => {
    renderAt('/admin/quests/new');
    expect(screen.getByLabelText(/Live on the quest board/).checked).toBe(false);
  });

  it('shows the 409 message and stays on the form when the slug is taken', async () => {
    api.createQuest.mockRejectedValue(new api.ApiError(409, 'a quest with the slug "first-contact" already exists'));
    renderAt('/admin/quests/new');
    type('Title', 'First Contact');
    type('Briefing', 'Agent...');
    fireEvent.click(screen.getByRole('button', { name: 'Create mission' }));

    expect((await screen.findByRole('alert')).textContent).toBe('a quest with the slug "first-contact" already exists');
    expect(field('Title').value).toBe('First Contact'); // nothing the admin typed is lost
    expect(screen.getByRole('button', { name: 'Create mission' }).disabled).toBe(false);
  });

  it('sends only one request on a double-click', async () => {
    let finish;
    api.createQuest.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderAt('/admin/quests/new');
    type('Title', 'Signal Boost');
    type('Briefing', 'Agent, boost the signal.');
    const button = screen.getByRole('button', { name: 'Create mission' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(screen.getByRole('button', { name: 'Saving…' }).disabled).toBe(true);
    expect(api.createQuest).toHaveBeenCalledTimes(1);
    finish(EXISTING);
    expect(await screen.findByRole('heading', { name: 'Mission list' })).toBeTruthy();
  });

  it("the browser's required check stops a submit with empty fields (no request sent)", () => {
    renderAt('/admin/quests/new');
    type('Title', 'Signal Boost');
    type('Briefing', 'Agent, boost the signal.');
    type('XP', '');
    fireEvent.click(screen.getByRole('button', { name: 'Create mission' }));
    expect(field('XP').validity.valueMissing).toBe(true);
    expect(api.createQuest).not.toHaveBeenCalled();
  });

  it('if the browser check is bypassed, an empty XP is sent as invalid, never silently as 0', async () => {
    api.createQuest.mockRejectedValue(new api.ApiError(400, 'xp: Invalid input: expected number, received null'));
    const { container } = renderAt('/admin/quests/new');
    type('Title', 'Signal Boost');
    type('XP', '');
    // Dispatching "submit" directly skips the browser's validation, like a crafted request would.
    fireEvent.submit(container.querySelector('form'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/xp/);
    expect(Number.isNaN(api.createQuest.mock.calls[0][0].xp)).toBe(true);
  });
});

describe('QuestEditor: edit mission', () => {
  afterEach(() => cleanup());

  it('loads the quest into the form, with the slug read-only', async () => {
    api.getAdminQuest.mockResolvedValue(EXISTING);
    renderAt('/admin/quests/first-contact/edit');

    expect(await screen.findByRole('heading', { name: 'Edit: First Contact' })).toBeTruthy();
    expect(api.getAdminQuest).toHaveBeenCalledWith('first-contact');
    expect(field('Title').value).toBe('First Contact');
    expect(field('XP').value).toBe('100');
    expect(field('Briefing').value).toBe('Agent, decode the signal log.');
    expect(field('Slug').readOnly).toBe(true);
  });

  it('saves changes with PATCH (never sending the slug in the body), then returns to the list', async () => {
    api.getAdminQuest.mockResolvedValue(EXISTING);
    api.updateQuest.mockResolvedValue({ ...EXISTING, xp: 150 });
    renderAt('/admin/quests/first-contact/edit');

    await screen.findByRole('heading', { name: 'Edit: First Contact' });
    type('XP', '150');
    fireEvent.click(screen.getByLabelText(/Live on the quest board/)); // unpublish
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByRole('heading', { name: 'Mission list' })).toBeTruthy();
    const [slug, changes] = api.updateQuest.mock.calls[0];
    expect(slug).toBe('first-contact');
    expect(changes.xp).toBe(150);
    expect(changes.isPublished).toBe(false);
    expect('slug' in changes).toBe(false);
  });

  it('does not suggest a new slug when the title is edited', async () => {
    api.getAdminQuest.mockResolvedValue(EXISTING);
    renderAt('/admin/quests/first-contact/edit');
    await screen.findByRole('heading', { name: 'Edit: First Contact' });
    type('Title', 'Totally New Name');
    expect(field('Slug').value).toBe('first-contact');
  });

  it('shows "No such mission" for an unknown slug', async () => {
    api.getAdminQuest.mockRejectedValue(new api.ApiError(404, 'quest not found'));
    renderAt('/admin/quests/ghost/edit');
    expect(await screen.findByRole('heading', { name: 'No such mission' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('shows an error when the quest cannot be loaded', async () => {
    api.getAdminQuest.mockRejectedValue(new TypeError('Failed to fetch'));
    renderAt('/admin/quests/first-contact/edit');
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('shows the server message when saving fails (e.g. a session that lost admin rights)', async () => {
    api.getAdminQuest.mockResolvedValue(EXISTING);
    api.updateQuest.mockRejectedValue(new api.ApiError(403, 'mission control is for admins only'));
    renderAt('/admin/quests/first-contact/edit');
    await screen.findByRole('heading', { name: 'Edit: First Contact' });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('mission control is for admins only'));
  });
});
