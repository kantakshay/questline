import { useState } from 'react';
import { submitPrReview } from '../../api/client';
import { formatDate } from './PrCommits';

const REVIEW_STATE = {
  APPROVED: { label: 'Approved', tone: 'success' },
  REQUEST_CHANGES: { label: 'Changes requested', tone: 'warning' },
  COMMENT: { label: 'Comment', tone: 'accent' },
};

// Same limits as the API (api/src/api/prSchemas.js), so mistakes show up before sending.
const BODY_MAX = 10_000;
const COMMENT_MAX = 5_000;
const MAX_COMMENTS = 50;

const EVENTS = [
  { value: 'APPROVE', label: 'Approve', hint: 'Mission accomplished: ready for mission control to merge.' },
  { value: 'REQUEST_CHANGES', label: 'Request changes', hint: 'Send the agent back with what to fix.' },
  { value: 'COMMENT', label: 'Comment', hint: 'Questions or notes, no verdict.' },
];

// Reviews tab: existing reviews (from Gitea) and the form to add yours. `reviews` is loaded by
// the page (useLoader), because the Files tab shows the same comments under their lines.
function PrReviews({ pr, reviews, drafts, setDrafts, filePaths }) {
  return (
    <div className="pr-reviews">
      {reviews.status === 'loading' && !reviews.data && <p className="quest-board-status">Loading reviews…</p>}
      {reviews.status === 'error' && (
        <div className="quest-board-status" role="alert">
          <p>The reviews couldn't be loaded.</p>
          <button type="button" className="quest-board-retry" onClick={reviews.retry}>
            Try again
          </button>
        </div>
      )}
      {reviews.status === 'ready' && reviews.data.length === 0 && (
        <p className="quest-board-status">No reviews yet. Be the first to debrief this mission.</p>
      )}
      {/* While re-loading after a submit, keep showing the old list instead of flashing "Loading". */}
      {reviews.data?.length > 0 && (
        <ul className="pr-review-list" aria-label="Reviews">
          {reviews.data.map((r) => (
            <ReviewItem key={r.id} review={r} />
          ))}
        </ul>
      )}

      {pr.canReview ? (
        <ReviewForm pr={pr} drafts={drafts} setDrafts={setDrafts} filePaths={filePaths} onSent={reviews.retry} />
      ) : (
        <p className="page-message">This mission is {pr.state}: the debrief is closed.</p>
      )}
    </div>
  );
}

function ReviewItem({ review }) {
  const state = REVIEW_STATE[review.state] ?? { label: review.state, tone: 'accent' };
  return (
    <li className="pr-review">
      <div className="pr-review-head">
        <span className="pr-review-author">@{review.reviewerLogin ?? 'unknown'}</span>
        <span className={`pr-badge pr-badge-${state.tone}`}>{state.label}</span>
        {review.stale && (
          <span className="pr-badge pr-badge-muted" title="New commits were pushed after this review">
            outdated
          </span>
        )}
        <span className="page-list-meta">{formatDate(review.submittedAt)}</span>
      </div>
      {review.body && <p className="pr-text">{review.body}</p>}
      {review.comments.length > 0 && (
        <ul className="pr-inline-list">
          {review.comments.map((c) => (
            <li key={c.id} className="pr-inline">
              <code className="pr-inline-where">
                {c.path}
                {c.line ? `:${c.line}` : ''}
              </code>
              <p className="pr-text">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

// What's wrong with this review, or null. Mirrors the API's zod rules.
export function validateReview({ event, body, comments }) {
  const text = body.trim();
  if (text.length > BODY_MAX) return `Keep the review under ${BODY_MAX.toLocaleString()} characters.`;
  if (comments.length > MAX_COMMENTS) return `At most ${MAX_COMMENTS} inline comments per review.`;
  for (const [i, c] of comments.entries()) {
    const n = i + 1;
    if (!c.path.trim()) return `Inline comment ${n}: pick a file.`;
    if (!Number.isInteger(Number(c.line)) || Number(c.line) < 1) return `Inline comment ${n}: line must be 1 or more.`;
    if (!c.body.trim()) return `Inline comment ${n}: write something.`;
    if (c.body.trim().length > COMMENT_MAX) return `Inline comment ${n} is over ${COMMENT_MAX} characters.`;
  }
  if (event === 'REQUEST_CHANGES' && !text) return 'Say what needs to change.';
  if (event === 'COMMENT' && !text && comments.length === 0) return 'Write a comment or add an inline comment.';
  return null;
}

let draftSeq = 0;
export const newDraft = (path = '') => ({ key: `d${(draftSeq += 1)}`, path, line: '', body: '' });

function ReviewForm({ pr, drafts, setDrafts, filePaths, onSent }) {
  // Authors can reply, never judge their own mission (the API enforces this too: 403).
  const events = pr.canApprove ? EVENTS : EVENTS.filter((e) => e.value === 'COMMENT');
  const [event, setEvent] = useState(events[0].value);
  const [body, setBody] = useState('');
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(null);

  const updateDraft = (key, field, value) =>
    setDrafts((list) => list.map((d) => (d.key === key ? { ...d, [field]: value } : d)));

  async function handleSubmit(e) {
    e.preventDefault();
    setSent(null);
    const problem = validateReview({ event, body, comments: drafts });
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSending(true);
    try {
      await submitPrReview(pr.repoFullName, pr.number, {
        event,
        body: body.trim(),
        comments: drafts.map((d) => ({ path: d.path.trim(), line: Number(d.line), body: d.body.trim() })),
      });
      setBody('');
      setDrafts([]);
      setSent(EVENTS.find((x) => x.value === event).label);
      onSent();
    } catch (err) {
      setError(err.message);
      // 504 = unconfirmed, it may have been saved: reload the list so they can see before resending.
      if (err.status === 504) onSent();
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="admin-form pr-review-form" onSubmit={handleSubmit} aria-label="Your review" noValidate>
      <h2 className="quest-board-track-title">
        {pr.viewerRole === 'author' ? 'Reply to your reviewers' : 'Your debrief'}
      </h2>

      {events.length > 1 && (
        <fieldset className="pr-events">
          <legend className="visually-hidden">Verdict</legend>
          {events.map((ev) => (
            <label key={ev.value} className="pr-event">
              <input
                type="radio"
                name="event"
                value={ev.value}
                checked={event === ev.value}
                onChange={() => setEvent(ev.value)}
              />
              <span>
                <strong>{ev.label}</strong> <span className="admin-hint">{ev.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      <label className="admin-field">
        Review
        <textarea rows={6} value={body} maxLength={BODY_MAX} onChange={(e) => setBody(e.target.value)} />
      </label>

      <datalist id="pr-file-paths">
        {filePaths.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      {drafts.map((d, i) => (
        <fieldset key={d.key} className="pr-draft">
          <legend className="admin-hint">Inline comment {i + 1}</legend>
          <div className="admin-row">
            <label className="admin-field">
              File
              <input list="pr-file-paths" value={d.path} onChange={(e) => updateDraft(d.key, 'path', e.target.value)} />
            </label>
            <label className="admin-field">
              Line <span className="admin-hint">(in the new version)</span>
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={d.line}
                onChange={(e) => updateDraft(d.key, 'line', e.target.value)}
              />
            </label>
          </div>
          <label className="admin-field">
            Comment
            <textarea
              rows={3}
              maxLength={COMMENT_MAX}
              value={d.body}
              onChange={(e) => updateDraft(d.key, 'body', e.target.value)}
            />
          </label>
          <button
            type="button"
            className="pr-link-button"
            onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}
          >
            Remove inline comment {i + 1}
          </button>
        </fieldset>
      ))}

      <div className="admin-actions">
        <button
          type="button"
          className="pr-link-button"
          disabled={drafts.length >= MAX_COMMENTS}
          onClick={() => setDrafts((list) => [...list, newDraft()])}
        >
          + Add inline comment
        </button>
        <button type="submit" className="admin-button" disabled={sending}>
          {sending ? 'Sending…' : 'Submit review'}
        </button>
      </div>

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {sent && (
        <p className="page-message" role="status">
          {sent} sent. The mission status updates in a moment.
        </p>
      )}
    </form>
  );
}

export default PrReviews;
