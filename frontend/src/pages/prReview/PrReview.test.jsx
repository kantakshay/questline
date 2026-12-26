import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PrReview from './PrReview';
import { validateReview } from './PrReviews';
import * as api from '../../api/client';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal()),
  getPullRequestForReview: vi.fn(),
  listPrCommits: vi.fn(),
  listPrFiles: vi.fn(),
  listPrReviews: vi.fn(),
  submitPrReview: vi.fn(),
}));

const REPO = 'questline-missions/agent-dossier-ravi';
const PATH = `/prs/${REPO}/1`;

const pr = (overrides) => ({
  repoFullName: REPO,
  number: 1,
  title: 'Agent dossier',
  body: 'Built the dossier page.\nSecond line.',
  state: 'open',
  url: 'http://gitea.test/pr/1',
  authorLogin: 'ravi',
  headRef: 'mission',
  baseRef: 'main',
  additions: 3,
  deletions: 1,
  changedFiles: 2,
  questSlug: 'agent-dossier',
  questTitle: 'Agent Dossier',
  reviewStatus: 'in_review',
  reviewers: [{ login: 'priya', status: 'assigned' }],
  aiComment: null,
  viewerRole: 'reviewer',
  canReview: true,
  canApprove: true,
  ...overrides,
});

const patch = (path, line) =>
  [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, '@@ -1 +1 @@', '-old', `+${line}`].join('\n');

const file = (overrides) => ({
  path: 'src/a.js',
  oldPath: null,
  status: 'modified',
  binary: false,
  additions: 1,
  deletions: 1,
  patch: patch('src/a.js', 'const answer = 42;'),
  patchTooLarge: false,
  ...overrides,
});

let location;
function LocationProbe() {
  location = useLocation();
  return null;
}

const renderAt = (path = PATH) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <LocationProbe />
      <Routes>
        <Route path="/prs/:owner/:repo/:number" element={<PrReview />} />
      </Routes>
    </MemoryRouter>,
  );

// Our file header; diff2html prints the file name again inside its own (hidden) header.
const HEADER = '.pr-file-path';
const tab = (name) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

describe('PR review page', () => {
  beforeEach(() => {
    api.listPrCommits.mockResolvedValue({ commits: [], page: 1, limit: 30, hasMore: false });
    api.listPrFiles.mockResolvedValue({ files: [file()], page: 1, limit: 50, totalFiles: 1, hasMore: false });
    api.listPrReviews.mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  // ---- loading + access ------------------------------------------------------

  it('loads the PR named in the URL and shows the overview', async () => {
    api.getPullRequestForReview.mockResolvedValue(
      pr({ aiComment: { body: 'Consider an empty-state message.', model: 'x', createdAt: null } }),
    );
    renderAt();
    expect(screen.getByText('Loading the mission debrief…')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Agent dossier' })).toBeTruthy();
    expect(api.getPullRequestForReview).toHaveBeenCalledWith(REPO, '1');
    expect(screen.getByText(/You're the field reviewer/)).toBeTruthy();
    expect(screen.getByText('@priya')).toBeTruthy();
    expect(screen.getByText(/Consider an empty-state message/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in Gitea ↗' }).getAttribute('href')).toBe('http://gitea.test/pr/1');
    expect(screen.getByRole('link', { name: 'Agent Dossier' }).getAttribute('href')).toBe('/quests/agent-dossier');
  });

  it('shows the PR body as plain text, never as HTML', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr({ body: '<img src=x onerror="alert(1)">hi' }));
    const { container } = renderAt();
    expect(await screen.findByText('<img src=x onerror="alert(1)">hi')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });

  it('404 (not yours, or no such PR) explains who can open a debrief; no retry offered', async () => {
    api.getPullRequestForReview.mockRejectedValue(new api.ApiError(404, 'pull request not found'));
    renderAt();
    expect(await screen.findByText('Mission debrief not found.')).toBeTruthy();
    expect(screen.getByText(/only the agent, their assigned reviewers and mission control/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('other errors can be retried', async () => {
    api.getPullRequestForReview.mockRejectedValueOnce(new api.ApiError(502, 'down')).mockResolvedValue(pr());
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Agent dossier' })).toBeTruthy();
  });

  // ---- tabs ------------------------------------------------------------------

  it('tabs load their data only when first opened, and keep it when you come back', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    renderAt();
    await screen.findByRole('heading', { name: 'Agent dossier' });
    expect(api.listPrCommits).not.toHaveBeenCalled();
    expect(api.listPrFiles).not.toHaveBeenCalled();

    fireEvent.click(tab('Commits'));
    expect(tab('Commits').getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(api.listPrCommits).toHaveBeenCalledTimes(1));
    expect(location.search).toBe('?tab=commits');

    fireEvent.click(tab('Overview'));
    fireEvent.click(tab('Commits'));
    expect(api.listPrCommits).toHaveBeenCalledTimes(1);
    expect(location.search).toBe('?tab=commits');
  });

  it('arrow keys move between tabs (keyboard users); ?tab= deep-links; a bad ?tab= falls back', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    renderAt(`${PATH}?tab=files`);
    expect(await screen.findByText('1 file changed')).toBeTruthy();
    expect(tab('Files').getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(tab('Files'), { key: 'ArrowRight' });
    expect(tab('Reviews').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('Reviews'));
    fireEvent.keyDown(tab('Reviews'), { key: 'ArrowRight' }); // wraps around
    expect(tab('Overview').getAttribute('aria-selected')).toBe('true');
    expect(location.search).toBe('');

    cleanup();
    renderAt(`${PATH}?tab=../../admin`);
    await screen.findByRole('heading', { name: 'Agent dossier' });
    expect(tab('Overview').getAttribute('aria-selected')).toBe('true');
  });

  // ---- files -----------------------------------------------------------------

  it('files: renders each diff with diff2html', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    renderAt(`${PATH}?tab=files`);
    expect(await screen.findByText('src/a.js', { selector: HEADER })).toBeTruthy();
    // diff2html wraps tokens in spans, so look at the rendered container's text.
    await waitFor(() => expect(document.querySelector('.pr-diff')?.textContent).toContain('const answer = 42;'));
    expect(api.listPrFiles).toHaveBeenCalledWith(REPO, 1, { page: 1, limit: 50 });
  });

  it('files: a hostile diff is shown as text, no script or img element is created', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    const evil = '<img src=x onerror=alert(1)>.js';
    api.listPrFiles.mockResolvedValue({
      files: [file({ path: evil, patch: patch(evil, '<script>alert(1)</script>') })],
      page: 1,
      limit: 50,
      totalFiles: 1,
      hasMore: false,
    });
    renderAt(`${PATH}?tab=files`);
    await waitFor(() => expect(document.querySelector('.pr-diff')?.textContent).toContain('<script>alert(1)</script>'));
    expect(document.querySelector('.pr-diff script')).toBeNull();
    expect(document.querySelector('.pr-diff img')).toBeNull();
    expect(screen.getByText(evil, { selector: HEADER })).toBeTruthy(); // our header, as text
  });

  it('files: binary and too-large files get a note instead of a diff; Load more appends', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles
      .mockResolvedValueOnce({
        files: [
          file({ path: 'logo.png', binary: true, patch: 'x' }),
          file({ path: 'big.js', patch: null, patchTooLarge: true }),
        ],
        page: 1,
        limit: 50,
        totalFiles: 3,
        hasMore: true,
      })
      .mockResolvedValueOnce({ files: [file({ path: 'last.js' })], page: 2, limit: 50, totalFiles: 3, hasMore: false });
    renderAt(`${PATH}?tab=files`);
    expect(await screen.findByText('Binary file: not shown.')).toBeTruthy();
    expect(screen.getByText(/too large to show here/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more files' }));
    expect(await screen.findByText('last.js', { selector: HEADER })).toBeTruthy();
    expect(screen.getByText('logo.png', { selector: HEADER })).toBeTruthy(); // kept, not replaced
    expect(api.listPrFiles).toHaveBeenLastCalledWith(REPO, 1, { page: 2, limit: 50 });
    expect(screen.queryByRole('button', { name: 'Load more files' })).toBeNull();
  });

  it('files: a diff too large for the API (422) sends you to Gitea', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockRejectedValue(
      new api.ApiError(422, 'this diff is too large to show here; open the pull request in Gitea'),
    );
    renderAt(`${PATH}?tab=files`);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/too large/)).toBeTruthy();
    expect(within(alert).getByRole('link', { name: 'Open in Gitea ↗' }).getAttribute('href')).toBe(
      'http://gitea.test/pr/1',
    );
  });

  // ---- review comments in the Files tab ----------------------------------------

  const MULTI = [
    'diff --git a/src/a.js b/src/a.js',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -1,3 +1,3 @@',
    ' one',
    '-two',
    '+TWO',
    ' three',
  ].join('\n');
  const reviewWith = (comments, extra = {}) => ({
    id: 3,
    reviewerLogin: 'priya',
    state: 'REQUEST_CHANGES',
    body: 'See inline',
    stale: false,
    submittedAt: null,
    comments,
    ...extra,
  });
  // The line numbers shown on the diff row a comment thread sits under.
  const rowAbove = (thread) => {
    const row = thread.closest('tr').previousElementSibling;
    return {
      old: row.querySelector('.line-num1').textContent.trim(),
      new: row.querySelector('.line-num2').textContent.trim(),
    };
  };

  it('files: review comments appear right under the line they were written on', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue({
      files: [file({ patch: MULTI })],
      page: 1,
      limit: 50,
      totalFiles: 1,
      hasMore: false,
    });
    api.listPrReviews.mockResolvedValue([
      reviewWith([
        { id: 11, path: 'src/a.js', line: 2, body: 'Why uppercase?' },
        { id: 12, path: 'src/a.js', line: 2, body: 'Also: naming.' },
        { id: 13, path: 'src/a.js', line: null, oldLine: 2, body: 'Keep the old one?' },
      ]),
    ]);
    renderAt(`${PATH}?tab=files`);

    const onNew = await screen.findByRole('group', { name: 'Review comments on line 2' });
    expect(rowAbove(onNew)).toEqual({ old: '', new: '2' }); // the added line "TWO"
    // Two comments on the same line share one thread, in order.
    expect(within(onNew).getAllByText(/@priya · Changes requested/)).toHaveLength(2);
    expect(onNew.textContent).toMatch(/Why uppercase\?.*Also: naming\./);

    const onOld = screen.getByRole('group', { name: 'Review comments on removed line 2' });
    expect(rowAbove(onOld)).toEqual({ old: '2', new: '' }); // the removed line "two"
    expect(screen.getByText('3 comments')).toBeTruthy();
  });

  it('files: a comment body is shown as text, never HTML', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue({
      files: [file({ patch: MULTI })],
      page: 1,
      limit: 50,
      totalFiles: 1,
      hasMore: false,
    });
    api.listPrReviews.mockResolvedValue([
      reviewWith([{ id: 11, path: 'src/a.js', line: 1, body: '<img src=x onerror=alert(1)>' }]),
    ]);
    renderAt(`${PATH}?tab=files`);
    const thread = await screen.findByRole('group', { name: 'Review comments on line 1' });
    expect(thread.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(document.querySelector('.pr-diff img')).toBeNull();
  });

  it('files: comments on lines not in the diff (outdated) are listed above it, not lost', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue({
      files: [file({ patch: MULTI })],
      page: 1,
      limit: 50,
      totalFiles: 1,
      hasMore: false,
    });
    api.listPrReviews.mockResolvedValue([
      reviewWith([{ id: 11, path: 'src/a.js', line: 40, body: 'This moved' }], { stale: true }),
    ]);
    renderAt(`${PATH}?tab=files`);
    const aside = await screen.findByRole('group', { name: 'Comments on lines not shown in this diff' });
    expect(within(aside).getByText('This moved')).toBeTruthy();
    expect(within(aside).getByText(/line 40 · outdated/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: /Review comments on line/ })).toBeNull();
  });

  it('files: comments on a binary or too-large file are listed (there is no diff to attach to)', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue({
      files: [file({ path: 'big.js', patch: null, patchTooLarge: true })],
      page: 1,
      limit: 50,
      totalFiles: 1,
      hasMore: false,
    });
    api.listPrReviews.mockResolvedValue([reviewWith([{ id: 11, path: 'big.js', line: 3, body: 'Split this file' }])]);
    renderAt(`${PATH}?tab=files`);
    expect(await screen.findByText('Split this file')).toBeTruthy();
    expect(screen.getByText(/too large to show here/)).toBeTruthy();
  });

  it('files: a review you submit shows up under its line without reloading the page', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue({
      files: [file({ patch: MULTI })],
      page: 1,
      limit: 50,
      totalFiles: 1,
      hasMore: false,
    });
    api.submitPrReview.mockResolvedValue({ id: 9 });
    api.listPrReviews
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        reviewWith([{ id: 21, path: 'src/a.js', line: 3, body: 'Fresh feedback' }], { state: 'COMMENT' }),
      ]);
    renderAt(`${PATH}?tab=files`);
    await screen.findByText('src/a.js', { selector: HEADER });
    expect(screen.queryByRole('group', { name: /Review comments/ })).toBeNull();

    fireEvent.click(tab('Reviews'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Review' }), { target: { value: 'Fresh feedback' } });
    fireEvent.click(screen.getByRole('radio', { name: /^Comment/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await screen.findByText(/Comment sent/);

    fireEvent.click(tab('Files'));
    const thread = await screen.findByRole('group', { name: 'Review comments on line 3' });
    expect(rowAbove(thread).new).toBe('3');
    expect(api.listPrReviews).toHaveBeenCalledTimes(2); // one shared list for both tabs
  });

  // ---- replying in a thread (Files tab) -----------------------------------------

  const multiFiles = { files: [file({ patch: MULTI })], page: 1, limit: 50, totalFiles: 1, hasMore: false };
  const openReply = (thread) => {
    fireEvent.click(within(thread).getByRole('button', { name: 'Reply' }));
    return within(thread).getByRole('textbox', { name: 'Your reply' });
  };

  it('reply: posts a COMMENT on the same new-file line, and the reply appears in the thread', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue(multiFiles);
    api.submitPrReview.mockResolvedValue({ id: 9 });
    const first = { id: 11, path: 'src/a.js', line: 2, body: 'Why uppercase?' };
    api.listPrReviews.mockResolvedValueOnce([reviewWith([first])]).mockResolvedValue([
      reviewWith([first]),
      reviewWith([{ id: 12, path: 'src/a.js', line: 2, body: 'House style.' }], {
        id: 4,
        reviewerLogin: 'priya',
        state: 'COMMENT',
      }),
    ]);
    renderAt(`${PATH}?tab=files`);
    const thread = await screen.findByRole('group', { name: 'Review comments on line 2' });

    fireEvent.change(openReply(thread), { target: { value: '  House style.  ' } });
    fireEvent.click(within(thread).getByRole('button', { name: 'Send reply' }));

    // selector: the comment body, not the textarea that still holds the same words while sending.
    await waitFor(() => expect(within(thread).getByText('House style.', { selector: '.pr-text' })).toBeTruthy());
    expect(api.submitPrReview).toHaveBeenCalledWith(REPO, 1, {
      event: 'COMMENT',
      body: '',
      comments: [{ path: 'src/a.js', line: 2, body: 'House style.' }],
    });
    // Same <tr> under the same line: the thread grew, it wasn't moved or duplicated.
    expect(screen.getAllByRole('group', { name: 'Review comments on line 2' })).toHaveLength(1);
    expect(within(thread).queryByRole('textbox', { name: 'Your reply' })).toBeNull(); // form closed
  });

  it('reply: on a removed line it is sent with oldLine (no new-file line exists)', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue(multiFiles);
    api.submitPrReview.mockResolvedValue({ id: 9 });
    api.listPrReviews.mockResolvedValue([
      reviewWith([{ id: 13, path: 'src/a.js', line: null, oldLine: 2, body: 'Keep the old one?' }]),
    ]);
    renderAt(`${PATH}?tab=files`);
    const thread = await screen.findByRole('group', { name: 'Review comments on removed line 2' });

    fireEvent.change(openReply(thread), { target: { value: 'No, it was unused.' } });
    fireEvent.click(within(thread).getByRole('button', { name: 'Send reply' }));

    await waitFor(() => expect(api.submitPrReview).toHaveBeenCalled());
    expect(api.submitPrReview.mock.calls[0][2].comments).toEqual([
      { path: 'src/a.js', oldLine: 2, body: 'No, it was unused.' },
    ]);
  });

  it('reply: an empty reply is refused before sending', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue(multiFiles);
    api.listPrReviews.mockResolvedValue([reviewWith([{ id: 11, path: 'src/a.js', line: 2, body: 'Why?' }])]);
    renderAt(`${PATH}?tab=files`);
    const thread = await screen.findByRole('group', { name: 'Review comments on line 2' });

    fireEvent.change(openReply(thread), { target: { value: '   ' } });
    fireEvent.click(within(thread).getByRole('button', { name: 'Send reply' }));

    expect(within(thread).getByRole('alert').textContent).toBe('Write a reply first.');
    expect(api.submitPrReview).not.toHaveBeenCalled();
  });

  it('reply: the server refusing it shows the message and keeps the text', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue(multiFiles);
    api.submitPrReview.mockRejectedValue(new api.ApiError(502, 'Gitea is unreachable'));
    api.listPrReviews.mockResolvedValue([reviewWith([{ id: 11, path: 'src/a.js', line: 2, body: 'Why?' }])]);
    renderAt(`${PATH}?tab=files`);
    const thread = await screen.findByRole('group', { name: 'Review comments on line 2' });

    fireEvent.change(openReply(thread), { target: { value: 'Because reasons.' } });
    fireEvent.click(within(thread).getByRole('button', { name: 'Send reply' }));

    expect((await within(thread).findByRole('alert')).textContent).toBe('Gitea is unreachable');
    expect(within(thread).getByRole('textbox', { name: 'Your reply' }).value).toBe('Because reasons.');
    expect(api.listPrReviews).toHaveBeenCalledTimes(1); // nothing was posted, nothing to reload
  });

  const unconfirmed = () =>
    new api.ApiError(504, 'Gitea took too long to confirm. Your review may still have been saved');

  it('reply: Gitea times out but DID save it → treated as sent, no error, nothing to resend', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue(multiFiles);
    api.submitPrReview.mockRejectedValue(unconfirmed());
    const first = { id: 11, path: 'src/a.js', line: 2, body: 'Why?' };
    api.listPrReviews
      .mockResolvedValueOnce([reviewWith([first])])
      .mockResolvedValue([
        reviewWith([first]),
        reviewWith([{ id: 12, path: 'src/a.js', line: 2, body: 'Because.' }], { id: 4, state: 'COMMENT' }),
      ]);
    renderAt(`${PATH}?tab=files`);
    const thread = await screen.findByRole('group', { name: 'Review comments on line 2' });

    fireEvent.change(openReply(thread), { target: { value: 'Because.' } });
    fireEvent.click(within(thread).getByRole('button', { name: 'Send reply' }));

    await waitFor(() => expect(within(thread).getByText('Because.', { selector: '.pr-text' })).toBeTruthy());
    expect(within(thread).queryByRole('textbox', { name: 'Your reply' })).toBeNull();
    expect(within(thread).queryByRole('alert')).toBeNull();
    expect(api.submitPrReview).toHaveBeenCalledTimes(1); // never re-sent automatically
  });

  it("reply: Gitea times out and it ISN'T there → warns to check before resending, keeps the text", async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue(multiFiles);
    api.submitPrReview.mockRejectedValue(unconfirmed());
    // A different comment by someone else on the same line doesn't count as "your reply landed".
    api.listPrReviews.mockResolvedValue([
      reviewWith([
        { id: 11, path: 'src/a.js', line: 2, body: 'Why?' },
        { id: 13, path: 'src/a.js', line: 3, body: 'Because.' },
      ]),
    ]);
    renderAt(`${PATH}?tab=files`);
    const thread = await screen.findByRole('group', { name: 'Review comments on line 2' });

    fireEvent.change(openReply(thread), { target: { value: 'Because.' } });
    fireEvent.click(within(thread).getByRole('button', { name: 'Send reply' }));

    const alert = await within(thread).findByRole('alert');
    expect(alert.textContent).toMatch(/didn't confirm your reply in time.*check the thread before sending it again/);
    expect(within(thread).getByRole('textbox', { name: 'Your reply' }).value).toBe('Because.');
    expect(api.submitPrReview).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.listPrReviews.mock.calls.length).toBeGreaterThanOrEqual(3)); // checked + reloaded
  });

  it('review form: an unconfirmed (504) review shows the warning and reloads the list to check', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.submitPrReview.mockRejectedValue(unconfirmed());
    renderAt(`${PATH}?tab=reviews`);
    const box = await screen.findByRole('textbox', { name: 'Review' });
    fireEvent.change(box, { target: { value: 'Looks good' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/may still have been saved/);
    expect(screen.getByRole('textbox', { name: 'Review' }).value).toBe('Looks good');
    await waitFor(() => expect(api.listPrReviews).toHaveBeenCalledTimes(2));
  });

  it('review form: other failures (502) do not reload: nothing was saved', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.submitPrReview.mockRejectedValue(new api.ApiError(502, "Gitea couldn't be reached; try again"));
    renderAt(`${PATH}?tab=reviews`);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Review' }), { target: { value: 'Looks good' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't be reached/);
    expect(api.listPrReviews).toHaveBeenCalledTimes(1);
  });

  it('reply: a half-written reply in another thread survives the reload after sending one', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrFiles.mockResolvedValue(multiFiles);
    api.submitPrReview.mockResolvedValue({ id: 9 });
    const two = [
      { id: 11, path: 'src/a.js', line: 1, body: 'First' },
      { id: 12, path: 'src/a.js', line: 3, body: 'Second' },
    ];
    api.listPrReviews
      .mockResolvedValueOnce([reviewWith(two)])
      .mockResolvedValue([reviewWith([...two, { id: 13, path: 'src/a.js', line: 1, body: 'Done' }])]);
    renderAt(`${PATH}?tab=files`);
    const onOne = await screen.findByRole('group', { name: 'Review comments on line 1' });
    const onThree = screen.getByRole('group', { name: 'Review comments on line 3' });

    fireEvent.change(openReply(onThree), { target: { value: 'Still typing…' } });
    fireEvent.change(openReply(onOne), { target: { value: 'Done' } });
    fireEvent.click(within(onOne).getByRole('button', { name: 'Send reply' }));

    await waitFor(() => expect(within(onOne).getByText('Done', { selector: '.pr-text' })).toBeTruthy());
    expect(within(onThree).getByRole('textbox', { name: 'Your reply' }).value).toBe('Still typing…');
  });

  it("reply: the PR author's comments are labelled (author) so the conversation is easy to follow", async () => {
    api.getPullRequestForReview.mockResolvedValue(pr({ viewerRole: 'author', canApprove: false }));
    api.listPrFiles.mockResolvedValue(multiFiles);
    api.listPrReviews.mockResolvedValue([
      reviewWith([{ id: 11, path: 'src/a.js', line: 2, body: 'Why?' }]),
      reviewWith([{ id: 12, path: 'src/a.js', line: 2, body: 'Style guide.' }], {
        id: 4,
        reviewerLogin: 'Ravi', // case doesn't matter, like Gitea logins
        state: 'COMMENT',
      }),
    ]);
    renderAt(`${PATH}?tab=files`);
    const thread = await screen.findByRole('group', { name: 'Review comments on line 2' });
    expect(within(thread).getByText('@Ravi (author) · Comment')).toBeTruthy();
    expect(within(thread).getByText('@priya · Changes requested')).toBeTruthy();
    // The author can reply in the thread too (replying is how they answer a reviewer).
    expect(within(thread).getByRole('button', { name: 'Reply' })).toBeTruthy();
  });

  // ---- commits ---------------------------------------------------------------

  it('commits: subject, body, author and short sha', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrCommits.mockResolvedValue({
      commits: [
        {
          sha: 'abcdef1234',
          message: 'feat: dossier\n\nAdds the page.',
          authorName: 'Ravi',
          authoredAt: null,
          url: null,
        },
      ],
      page: 1,
      limit: 30,
      hasMore: false,
    });
    renderAt(`${PATH}?tab=commits`);
    expect(await screen.findByText('feat: dossier')).toBeTruthy();
    expect(screen.getByText('Adds the page.')).toBeTruthy();
    expect(screen.getByText('abcdef1')).toBeTruthy();
  });

  // ---- reviews ---------------------------------------------------------------

  it('reviews: lists verdicts with inline comments', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.listPrReviews.mockResolvedValue([
      {
        id: 3,
        reviewerLogin: 'priya',
        state: 'REQUEST_CHANGES',
        body: 'Handle the empty roster.',
        stale: true,
        submittedAt: null,
        comments: [{ id: 11, path: 'src/a.js', line: 4, body: 'What if this is empty?' }],
      },
    ]);
    renderAt(`${PATH}?tab=reviews`);
    const list = await screen.findByRole('list', { name: 'Reviews' });
    expect(within(list).getByText('Changes requested')).toBeTruthy();
    expect(within(list).getByText('outdated')).toBeTruthy();
    expect(within(list).getByText('src/a.js:4')).toBeTruthy();
    expect(within(list).getByText('What if this is empty?')).toBeTruthy();
  });

  it('a reviewer approves: the review is sent, the form resets and the list reloads', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.submitPrReview.mockResolvedValue({ id: 9, state: 'APPROVED' });
    renderAt(`${PATH}?tab=reviews`);
    await screen.findByText(/No reviews yet/);
    fireEvent.click(screen.getByRole('radio', { name: /Approve/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Review' }), {
      target: { value: '  Mission accomplished  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));

    expect(await screen.findByText(/Approve sent/)).toBeTruthy();
    expect(api.submitPrReview).toHaveBeenCalledWith(REPO, 1, {
      event: 'APPROVE',
      body: 'Mission accomplished',
      comments: [],
    });
    expect(screen.getByRole('textbox', { name: 'Review' }).value).toBe('');
    expect(api.listPrReviews).toHaveBeenCalledTimes(2);
  });

  it('"Comment" on a file opens a prefilled inline comment; it is sent with its line', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.submitPrReview.mockResolvedValue({ id: 9 });
    renderAt(`${PATH}?tab=files`);
    fireEvent.click(await screen.findByRole('button', { name: 'Comment on src/a.js' }));

    expect(tab('Reviews').getAttribute('aria-selected')).toBe('true');
    expect(tab('Reviews').textContent).toContain('1 draft');
    const draft = screen.getByRole('group', { name: 'Inline comment 1' });
    expect(within(draft).getByRole('combobox', { name: 'File' }).value).toBe('src/a.js');
    fireEvent.change(within(draft).getByRole('spinbutton', { name: /Line/ }), { target: { value: '1' } });
    fireEvent.change(within(draft).getByRole('textbox', { name: 'Comment' }), { target: { value: 'Name this const' } });
    fireEvent.click(screen.getByRole('radio', { name: /^Comment/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));

    await waitFor(() =>
      expect(api.submitPrReview).toHaveBeenCalledWith(REPO, 1, {
        event: 'COMMENT',
        body: '',
        comments: [{ path: 'src/a.js', line: 1, body: 'Name this const' }],
      }),
    );
    // The drafts clear once the API has answered (not when the call starts).
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Inline comment 1' })).toBeNull());
  });

  it('invalid reviews are caught before sending (request changes needs a reason)', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    renderAt(`${PATH}?tab=reviews`);
    await screen.findByText(/No reviews yet/);
    fireEvent.click(screen.getByRole('radio', { name: /Request changes/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Say what needs to change.');
    expect(api.submitPrReview).not.toHaveBeenCalled();
  });

  it('the server refusing a review shows its message and keeps what you wrote', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr());
    api.submitPrReview.mockRejectedValue(new api.ApiError(422, 'Gitea rejected the review; check the file paths'));
    renderAt(`${PATH}?tab=reviews`);
    await screen.findByText(/No reviews yet/);
    fireEvent.change(screen.getByRole('textbox', { name: 'Review' }), { target: { value: 'Looks good' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Gitea rejected the review/);
    expect(screen.getByRole('textbox', { name: 'Review' }).value).toBe('Looks good');
  });

  it('the author can only reply: no Approve or Request changes', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr({ viewerRole: 'author', canApprove: false }));
    api.submitPrReview.mockResolvedValue({ id: 9 });
    renderAt(`${PATH}?tab=reviews`);
    expect(await screen.findByRole('heading', { name: 'Reply to your reviewers' })).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Review' }), { target: { value: 'Fixed, thanks!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() =>
      expect(api.submitPrReview).toHaveBeenCalledWith(REPO, 1, {
        event: 'COMMENT',
        body: 'Fixed, thanks!',
        comments: [],
      }),
    );
  });

  it('a merged mission shows reviews but no form, and files have no Comment or Reply button', async () => {
    api.getPullRequestForReview.mockResolvedValue(pr({ state: 'merged', canReview: false, canApprove: false }));
    api.listPrReviews.mockResolvedValue([
      { id: 3, reviewerLogin: 'priya', state: 'APPROVED', body: 'ok', stale: false, submittedAt: null, comments: [] },
      {
        id: 4,
        reviewerLogin: 'priya',
        state: 'COMMENT',
        body: '',
        stale: false,
        submittedAt: null,
        comments: [{ id: 11, path: 'src/a.js', line: 1, body: 'Nice' }],
      },
    ]);
    renderAt(`${PATH}?tab=reviews`);
    expect(await screen.findByText(/This mission is merged: the debrief is closed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Submit review' })).toBeNull();
    fireEvent.click(tab('Files'));
    const thread = await screen.findByRole('group', { name: 'Review comments on line 1' });
    expect(within(thread).getByText('Nice')).toBeTruthy(); // still readable
    expect(screen.queryByRole('button', { name: /Comment on/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
  });
});

describe('validateReview (same rules as the API)', () => {
  const ok = { event: 'APPROVE', body: '', comments: [] };
  const c = (o) => ({ path: 'a.js', line: '1', body: 'x', ...o });

  it('accepts a bare approval, a reasoned change request, and inline-only comments', () => {
    expect(validateReview(ok)).toBeNull();
    expect(validateReview({ ...ok, event: 'REQUEST_CHANGES', body: 'Fix the loop' })).toBeNull();
    expect(validateReview({ ...ok, event: 'COMMENT', comments: [c()] })).toBeNull();
  });

  it('rejects empty comments, bad lines, missing files and oversized text', () => {
    expect(validateReview({ ...ok, event: 'COMMENT', body: '   ' })).toMatch(/Write a comment/);
    expect(validateReview({ ...ok, comments: [c({ path: ' ' })] })).toMatch(/pick a file/);
    expect(validateReview({ ...ok, comments: [c({ line: '0' })] })).toMatch(/line must be 1/);
    expect(validateReview({ ...ok, comments: [c({ line: '1.5' })] })).toMatch(/line must be 1/);
    expect(validateReview({ ...ok, comments: [c({ line: '' })] })).toMatch(/line must be 1/);
    expect(validateReview({ ...ok, comments: [c({ body: '' })] })).toMatch(/write something/);
    expect(validateReview({ ...ok, body: 'x'.repeat(10_001) })).toMatch(/under 10,000/);
    expect(validateReview({ ...ok, comments: Array.from({ length: 51 }, () => c()) })).toMatch(/At most 50/);
  });
});
