import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { listOpenPullRequests, mergePullRequest, syncPullRequest } from '../../api/client';
import { REVIEW_STATUS_LABEL, reviewPagePath } from '../../missions/status';
import '../QuestBoard.css';
import '../pages.css';

const prKey = (pr) => `${pr.repoFullName}#${pr.number}`;

// M7: the admin's PR queue. Merge goes through the Gitea API; "Sync" re-reads a PR from Gitea
// when a webhook went missing (the "did my parcel arrive? check the tracking page" button).
function AdminPrs() {
  const [status, setStatus] = useState('loading');
  const [prs, setPrs] = useState([]);
  const [attempt, setAttempt] = useState(0);
  const [working, setWorking] = useState(null); // key of the PR being merged/synced
  const [message, setMessage] = useState(null); // { tone: 'ok' | 'error', text }

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    listOpenPullRequests()
      .then((data) => {
        if (cancelled) return;
        setPrs(data);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  async function act(pr, action) {
    const key = prKey(pr);
    if (action === 'merge' && !window.confirm(`Merge ${key} "${pr.title}"?`)) return;
    setWorking(key);
    setMessage(null);
    try {
      const result =
        action === 'merge'
          ? await mergePullRequest(pr.repoFullName, pr.number)
          : await syncPullRequest(pr.repoFullName, pr.number);
      if (result.state === 'open') {
        setMessage({ tone: 'ok', text: `${key} is still open in Gitea.` });
      } else if (result.state === 'merging') {
        setMessage({ tone: 'ok', text: `${key}: merge accepted. Press Sync in a moment if it stays here.` });
      } else {
        setMessage({ tone: 'ok', text: `${key} is ${result.state}.` });
        setPrs((list) => list.filter((p) => prKey(p) !== key));
      }
    } catch (err) {
      setMessage({ tone: 'error', text: `${key}: ${err.message}` });
    } finally {
      setWorking(null);
    }
  }

  return (
    <div className="quest-board">
      <header className="quest-board-header admin-header">
        <div>
          <div className="quest-board-eyebrow">Mission control</div>
          <h1 className="quest-board-title">PR queue</h1>
          <p className="quest-board-intro">Open pull requests, oldest first. You make the final call and merge.</p>
        </div>
        <button type="button" className="admin-button" onClick={() => setAttempt((n) => n + 1)}>
          Refresh
        </button>
      </header>

      {message && (
        <p className={message.tone === 'error' ? 'admin-error' : 'page-message'} role="status">
          {message.text}
        </p>
      )}

      {status === 'loading' && <p className="quest-board-status">Loading pull requests…</p>}
      {status === 'error' && (
        <p className="quest-board-status" role="alert">
          The PR queue couldn't be loaded.
        </p>
      )}
      {status === 'ready' && prs.length === 0 && (
        <p className="quest-board-status">No open pull requests. All quiet.</p>
      )}
      {status === 'ready' && prs.length > 0 && (
        <ul className="page-list" aria-label="Open pull requests">
          {prs.map((pr) => {
            const key = prKey(pr);
            const busy = working === key;
            return (
              <li key={key} className="page-list-item">
                <div>
                  <div className="page-list-title">
                    <a href={pr.url} target="_blank" rel="noopener noreferrer">
                      {pr.title}
                    </a>
                  </div>
                  <div className="page-list-meta">
                    {pr.questTitle ?? 'Practice repo'} · by @{pr.authorLogin} · {key} ·{' '}
                    {REVIEW_STATUS_LABEL[pr.reviewStatus] ?? pr.reviewStatus} · reviewers:{' '}
                    {pr.reviewers.length ? pr.reviewers.map((r) => `@${r}`).join(', ') : 'none'}
                  </div>
                </div>
                <div className="page-list-actions">
                  <Link
                    className="admin-button"
                    to={reviewPagePath(pr.repoFullName, pr.number)}
                    aria-label={`Review ${key}`}
                  >
                    Review
                  </Link>
                  <button
                    type="button"
                    className="admin-button"
                    disabled={working !== null}
                    onClick={() => act(pr, 'sync')}
                    aria-label={`Sync ${key}`}
                  >
                    Sync
                  </button>
                  <button
                    type="button"
                    className="admin-button"
                    disabled={working !== null}
                    onClick={() => act(pr, 'merge')}
                    aria-label={`Merge ${key}`}
                  >
                    {busy ? 'Working…' : 'Merge'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default AdminPrs;
