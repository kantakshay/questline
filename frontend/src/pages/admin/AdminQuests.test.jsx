import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminQuests from './AdminQuests';
import * as api from '../../api/client';

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, listAdminQuests: vi.fn() };
});

const QUESTS = [
  {
    slug: 'agent-dossier',
    title: 'Agent Dossier',
    track: 'frontend',
    language: 'javascript',
    difficulty: 'beginner',
    xp: 100,
    templateRepo: 'questline-templates/agent-dossier',
    sortOrder: 10,
    isPublished: true,
  },
  {
    slug: 'secret-draft',
    title: '<img src=x onerror=alert(1)>',
    track: 'backend',
    language: 'javascript',
    difficulty: 'advanced',
    xp: 500,
    templateRepo: 'questline-templates/secret-draft',
    sortOrder: 200,
    isPublished: false,
  },
];

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminQuests />
    </MemoryRouter>,
  );

describe('AdminQuests (mission control list)', () => {
  afterEach(() => cleanup());

  it('lists every quest with a Live or Draft badge and an edit link', async () => {
    api.listAdminQuests.mockResolvedValue(QUESTS);
    renderPage();

    const rows = await screen.findAllByRole('row');
    expect(rows).toHaveLength(3); // header + 2 quests
    expect(within(rows[1]).getByText('Agent Dossier')).toBeTruthy();
    expect(within(rows[1]).getByText('Live')).toBeTruthy();
    expect(within(rows[2]).getByText('Draft')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit Agent Dossier' }).getAttribute('href')).toBe(
      '/admin/quests/agent-dossier/edit',
    );
    expect(screen.getByRole('link', { name: '+ New mission' }).getAttribute('href')).toBe('/admin/quests/new');
  });

  it('shows titles as text, never as HTML', async () => {
    api.listAdminQuests.mockResolvedValue(QUESTS);
    const { container } = renderPage();
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows an empty state when there are no quests', async () => {
    api.listAdminQuests.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('No missions yet. Write the first one.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows an error with a retry that refetches', async () => {
    api.listAdminQuests.mockRejectedValueOnce(new api.ApiError(500, 'internal server error'));
    api.listAdminQuests.mockResolvedValueOnce(QUESTS);
    renderPage();

    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Agent Dossier')).toBeTruthy();
    expect(api.listAdminQuests).toHaveBeenCalledTimes(2);
  });
});
