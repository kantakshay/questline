import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReviewsPage from './Reviews';
import * as api from '../api/client';

const Reviews = () => (
  <MemoryRouter>
    <ReviewsPage />
  </MemoryRouter>
);

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal()),
  listMyReviews: vi.fn(),
}));

const review = (overrides) => ({
  status: 'assigned',
  repoFullName: 'questline-missions/first-contact-asha',
  number: 1,
  title: 'Add the landing page',
  url: 'http://gitea/questline-missions/first-contact-asha/pulls/1',
  authorLogin: 'asha',
  prState: 'open',
  reviewStatus: 'awaiting_review',
  questSlug: 'first-contact',
  questTitle: 'First Contact',
  ...overrides,
});

describe('Reviews page', () => {
  afterEach(() => cleanup());

  it('splits assignments into waiting and reviewed, with links to the PR in Gitea', async () => {
    api.listMyReviews.mockResolvedValue([
      review(),
      review({ status: 'completed', number: 2, title: 'Old one', prState: 'merged' }),
    ]);
    render(<Reviews />);

    const waiting = await screen.findByRole('region', { name: 'Waiting for you (1)' });
    expect(within(waiting).getByText('Add the landing page')).toBeTruthy();
    expect(within(waiting).getByText(/by @asha/)).toBeTruthy();
    const link = within(waiting).getByRole('link', { name: 'Open PR ↗' });
    expect(link.getAttribute('href')).toBe('http://gitea/questline-missions/first-contact-asha/pulls/1');
    expect(link.getAttribute('rel')).toContain('noopener');
    // The main action opens the in-app review page.
    expect(within(waiting).getByRole('link', { name: 'Review →' }).getAttribute('href')).toBe(
      '/prs/questline-missions/first-contact-asha/1',
    );

    const done = screen.getByRole('region', { name: 'Reviewed' });
    expect(within(done).getByText('Old one')).toBeTruthy();
    expect(within(done).getByRole('link', { name: 'View →' }).getAttribute('href')).toBe(
      '/prs/questline-missions/first-contact-asha/2',
    );
    expect(within(done).getByText(/merged/)).toBeTruthy();
  });

  it('explains how to become a reviewer when nothing is assigned', async () => {
    api.listMyReviews.mockResolvedValue([]);
    render(<Reviews />);
    expect(await screen.findByText(/Complete a mission and you become a field reviewer/)).toBeTruthy();
  });

  it('shows an error and retries', async () => {
    api.listMyReviews.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([]);
    render(<Reviews />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No reviews assigned yet/)).toBeTruthy();
  });
});
