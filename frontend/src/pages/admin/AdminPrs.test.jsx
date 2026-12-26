import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPrs from './AdminPrs';
import * as api from '../../api/client';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal()),
  listOpenPullRequests: vi.fn(),
  mergePullRequest: vi.fn(),
  syncPullRequest: vi.fn(),
}));

const PR = {
  repoFullName: 'questline-missions/first-contact-ravi',
  number: 1,
  title: 'Landing page',
  url: 'http://gitea/pr/1',
  authorLogin: 'ravi',
  reviewStatus: 'approved',
  questSlug: 'first-contact',
  questTitle: 'First Contact',
  reviewers: ['asha'],
  aiReviews: 0,
};
const KEY = 'questline-missions/first-contact-ravi#1';
const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminPrs />
    </MemoryRouter>,
  );

describe('Admin PR queue', () => {
  beforeEach(() => vi.spyOn(window, 'confirm').mockReturnValue(true));
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lists open PRs with author, review status and reviewers', async () => {
    api.listOpenPullRequests.mockResolvedValue([PR]);
    renderPage();
    expect(await screen.findByRole('link', { name: 'Landing page' })).toBeTruthy();
    expect(screen.getByText(/by @ravi/)).toBeTruthy();
    expect(screen.getByText(/Approved/)).toBeTruthy();
    expect(screen.getByText(/reviewers: @asha/)).toBeTruthy();
    expect(screen.getByRole('link', { name: `Review ${KEY}` }).getAttribute('href')).toBe(
      '/prs/questline-missions/first-contact-ravi/1',
    );
  });

  it('merges a PR after confirmation and removes it from the queue', async () => {
    api.listOpenPullRequests.mockResolvedValue([PR]);
    api.mergePullRequest.mockResolvedValue({ state: 'merged' });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: `Merge ${KEY}` }));
    await waitFor(() => expect(api.mergePullRequest).toHaveBeenCalledWith(PR.repoFullName, 1));
    expect(await screen.findByText(`${KEY} is merged.`)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Landing page' })).toBeNull();
  });

  it('does not merge without confirmation', async () => {
    window.confirm.mockReturnValue(false);
    api.listOpenPullRequests.mockResolvedValue([PR]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: `Merge ${KEY}` }));
    expect(api.mergePullRequest).not.toHaveBeenCalled();
  });

  it('keeps the PR and explains when Gitea refuses the merge', async () => {
    api.listOpenPullRequests.mockResolvedValue([PR]);
    api.mergePullRequest.mockRejectedValue(new api.ApiError(409, 'Gitea refused the merge'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: `Merge ${KEY}` }));
    expect(await screen.findByText(`${KEY}: Gitea refused the merge`)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Landing page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Merge ${KEY}` }).disabled).toBe(false);
  });

  it('a 202 "merging" answer keeps the PR and suggests Sync', async () => {
    api.listOpenPullRequests.mockResolvedValue([PR]);
    api.mergePullRequest.mockResolvedValue({ state: 'merging' });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: `Merge ${KEY}` }));
    expect(await screen.findByText(/Press Sync in a moment/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Landing page' })).toBeTruthy();
  });

  it('Sync removes a PR that turns out to be merged, and keeps one still open', async () => {
    api.listOpenPullRequests.mockResolvedValue([PR]);
    api.syncPullRequest.mockResolvedValueOnce({ state: 'open' }).mockResolvedValueOnce({ state: 'merged' });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: `Sync ${KEY}` }));
    expect(await screen.findByText(`${KEY} is still open in Gitea.`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Sync ${KEY}` }));
    expect(await screen.findByText(`${KEY} is merged.`)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Landing page' })).toBeNull();
  });

  it('shows an empty state when nothing is open', async () => {
    api.listOpenPullRequests.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/No open pull requests/)).toBeTruthy();
  });
});
