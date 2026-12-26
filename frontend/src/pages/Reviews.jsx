import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { listMyReviews } from '../api/client';
import { REVIEW_STATUS_LABEL, reviewPagePath } from '../missions/status';
import './QuestBoard.css';
import './pages.css';
import './prReview/PrReview.css';

// M6: pull requests you were assigned to review. You earn review duty for a mission by
// completing it yourself. The review happens on the PR review page (M11), or in Gitea.
function Reviews() {
  const [status, setStatus] = useState('loading');
  const [reviews, setReviews] = useState([]);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    listMyReviews()
      .then((data) => {
        if (cancelled) return;
        setReviews(data);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const waiting = reviews.filter((r) => r.status === 'assigned');
  const done = reviews.filter((r) => r.status !== 'assigned');

  return (
    <div className="quest-board">
      <header className="quest-board-header">
        <div className="quest-board-eyebrow">Field reviews</div>
        <h1 className="quest-board-title">Reviews for you</h1>
        <p className="quest-board-intro">
          Graduates of a mission review the next agents who attempt it. Read the changes, comment on the code, then
          approve or request changes.
        </p>
      </header>

      {status === 'loading' && <p className="quest-board-status">Loading review assignments…</p>}
      {status === 'error' && (
        <div className="quest-board-status" role="alert">
          <p>Review assignments couldn't be loaded.</p>
          <button type="button" className="quest-board-retry" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      {status === 'ready' && reviews.length === 0 && (
        <p className="quest-board-status">
          No reviews assigned yet. Complete a mission and you become a field reviewer for it.
        </p>
      )}

      {status === 'ready' && waiting.length > 0 && (
        <section aria-labelledby="reviews-waiting" className="quest-board-track">
          <h2 id="reviews-waiting" className="quest-board-track-title">
            Waiting for you ({waiting.length})
          </h2>
          <ReviewList reviews={waiting} />
        </section>
      )}
      {status === 'ready' && done.length > 0 && (
        <section aria-labelledby="reviews-done" className="quest-board-track">
          <h2 id="reviews-done" className="quest-board-track-title">
            Reviewed
          </h2>
          <ReviewList reviews={done} />
        </section>
      )}
    </div>
  );
}

function ReviewList({ reviews }) {
  return (
    <ul className="page-list">
      {reviews.map((r) => (
        <li key={`${r.repoFullName}#${r.number}`} className="page-list-item">
          <div>
            <div className="page-list-title">{r.title}</div>
            <div className="page-list-meta">
              {r.questTitle ?? 'Practice repo'} · by @{r.authorLogin} · {r.repoFullName}#{r.number} ·{' '}
              {r.prState === 'open' ? (REVIEW_STATUS_LABEL[r.reviewStatus] ?? r.reviewStatus) : r.prState}
            </div>
          </div>
          <div className="page-list-actions">
            <Link className="admin-button" to={reviewPagePath(r.repoFullName, r.number)}>
              {r.status === 'assigned' && r.prState === 'open' ? 'Review →' : 'View →'}
            </Link>
            <a className="pr-link-button" href={r.url} target="_blank" rel="noopener noreferrer">
              Open PR ↗
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default Reviews;
