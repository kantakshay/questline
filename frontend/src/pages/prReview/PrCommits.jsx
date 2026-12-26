import { useEffect, useState } from 'react';
import { listPrCommits } from '../../api/client';

const PAGE_SIZE = 30;

// Commits tab: what the agent pushed, newest last (Gitea's order), 30 at a time.
function PrCommits({ repoFullName, number }) {
  const [commits, setCommits] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    listPrCommits(repoFullName, number, { page, limit: PAGE_SIZE })
      .then((data) => {
        if (cancelled) return;
        setCommits((prev) => (page === 1 ? data.commits : [...prev, ...data.commits]));
        setHasMore(data.hasMore);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [repoFullName, number, page, attempt]);

  if (status === 'error' && commits.length === 0) {
    return (
      <div className="quest-board-status" role="alert">
        <p>The commits couldn't be loaded.</p>
        <button type="button" className="quest-board-retry" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  }
  if (status === 'loading' && commits.length === 0) return <p className="quest-board-status">Loading commits…</p>;
  if (commits.length === 0) return <p className="quest-board-status">No commits on this pull request.</p>;

  return (
    <>
      <ul className="page-list" aria-label="Commits">
        {commits.map((c) => {
          const [subject, ...rest] = c.message.split('\n');
          return (
            <li key={c.sha} className="page-list-item">
              <div>
                <div className="page-list-title">{subject}</div>
                {rest.join('\n').trim() && <p className="pr-commit-body">{rest.join('\n').trim()}</p>}
                <div className="page-list-meta">
                  {c.authorName ?? 'unknown'} · {formatDate(c.authoredAt)}
                </div>
              </div>
              {c.url ? (
                <a className="pr-sha" href={c.url} target="_blank" rel="noopener noreferrer">
                  {c.sha.slice(0, 7)}
                </a>
              ) : (
                <code className="pr-sha">{c.sha.slice(0, 7)}</code>
              )}
            </li>
          );
        })}
      </ul>
      {hasMore && (
        <button
          type="button"
          className="admin-button pr-more"
          disabled={status === 'loading'}
          onClick={() => setPage((p) => p + 1)}
        >
          {status === 'loading' ? 'Loading…' : 'Load more commits'}
        </button>
      )}
    </>
  );
}

export function formatDate(value) {
  if (!value) return 'unknown date';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'unknown date'
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default PrCommits;
