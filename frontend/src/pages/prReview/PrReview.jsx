import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { getPullRequestForReview, listPrReviews, submitPrReview } from '../../api/client';
import { commentsByPath } from './inlineComments';
import { REVIEW_STATUS_LABEL } from '../../missions/status';
import useLoader from './useLoader';
import PrCommits from './PrCommits';
import PrFiles from './PrFiles';
import PrReviews, { newDraft } from './PrReviews';
import '../QuestBoard.css';
import '../pages.css';
import './PrReview.css';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'commits', label: 'Commits' },
  { id: 'files', label: 'Files' },
  { id: 'reviews', label: 'Reviews' },
];
const TAB_IDS = TABS.map((t) => t.id);

const ROLE_LINE = {
  author: 'Your mission. Reviewers debrief it here; you can reply.',
  reviewer: "You're the field reviewer on this mission.",
  admin: 'Mission control view.',
};

// M11: review a PR without leaving Questline. /prs/:owner/:repo/:number
// The data comes from Gitea through the API; only the author, the assigned reviewers and admins
// get in (anyone else gets 404 from the API, shown here as "not found").
function PrReview() {
  const { owner, repo, number } = useParams();
  const repoFullName = `${owner}/${repo}`;
  const pr = useLoader(() => getPullRequestForReview(repoFullName, number), [repoFullName, number]);

  if (pr.status === 'loading' && !pr.data) {
    return (
      <div className="quest-board">
        <p className="quest-board-status">Loading the mission debrief…</p>
      </div>
    );
  }
  if (pr.status === 'error') return <LoadError error={pr.error} onRetry={pr.retry} />;
  // key: a different PR in the URL starts fresh (tabs, drafts, loaded files).
  return <PrReviewLoaded key={`${repoFullName}#${number}`} pr={pr.data} />;
}

function PrReviewLoaded({ pr }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab');
  const tab = TAB_IDS.includes(requested) ? requested : 'overview';
  // Tabs stay mounted once opened, so switching back doesn't reload them.
  const [visited, setVisited] = useState(() => new Set([tab]));
  const [drafts, setDrafts] = useState([]);
  const [filePaths, setFilePaths] = useState([]);
  const tabRefs = useRef({});
  // Loaded once for the page: the Reviews tab lists them, the Files tab shows their inline
  // comments under the lines. A review you submit reloads it, so both tabs update together.
  const reviews = useLoader(() => listPrReviews(pr.repoFullName, pr.number), [pr.repoFullName, pr.number]);
  const inlineComments = useMemo(() => commentsByPath(reviews.data), [reviews.data]);
  const reloadReviews = reviews.retry;

  // Reply in a thread from the Files tab: a COMMENT review with one inline comment on the same
  // spot, sent as you (the API uses Gitea sudo). Then reload, so the reply appears in the thread.
  // Throws on failure so the reply box can show the error and keep the text.
  const replyInThread = useCallback(
    async ({ path, line, oldLine, body }) => {
      try {
        await submitPrReview(pr.repoFullName, pr.number, {
          event: 'COMMENT',
          body: '',
          comments: [{ path, ...(line ? { line } : { oldLine }), body }],
        });
      } catch (err) {
        if (err.status !== 504) throw err;
        // 504 = Gitea didn't confirm in time; it may have saved the reply anyway. Look before
        // letting anyone press Send again (that's how a reply ends up posted twice).
        if (await replyLanded(pr, { path, line, oldLine, body })) {
          reloadReviews();
          return; // it's there: treat as sent
        }
        reloadReviews();
        throw new Error(
          "Gitea didn't confirm your reply in time, and it isn't in the thread yet. It may still appear in a moment: " +
            'wait and check the thread before sending it again.',
          { cause: err },
        );
      }
      reloadReviews();
    },
    [pr, reloadReviews],
  );

  const selectTab = useCallback(
    (id, { focus = false } = {}) => {
      setVisited((v) => (v.has(id) ? v : new Set(v).add(id)));
      setSearchParams(
        (params) => {
          const next = new URLSearchParams(params);
          if (id === 'overview') next.delete('tab');
          else next.set('tab', id);
          return next;
        },
        { replace: true },
      );
      if (focus) tabRefs.current[id]?.focus();
    },
    [setSearchParams],
  );

  // "Comment" on a file in the Files tab → a prefilled inline comment in the Reviews tab.
  const commentOnFile = useCallback(
    (path) => {
      setDrafts((list) => [...list, newDraft(path)]);
      selectTab('reviews');
    },
    [selectTab],
  );

  // Arrow keys move between tabs (the WAI-ARIA tabs pattern).
  function onTabKeyDown(e) {
    const i = TAB_IDS.indexOf(tab);
    const moves = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TAB_IDS.length - 1 };
    if (!(e.key in moves)) return;
    e.preventDefault();
    const next = TAB_IDS[(moves[e.key] + TAB_IDS.length) % TAB_IDS.length];
    selectTab(next, { focus: true });
  }

  const stateLabel =
    pr.state === 'open'
      ? (REVIEW_STATUS_LABEL[pr.reviewStatus] ?? pr.reviewStatus)
      : pr.state === 'merged'
        ? 'Merged'
        : 'Closed';

  return (
    <div className="quest-board pr-page">
      <header className="quest-board-header admin-header">
        <div>
          <div className="quest-board-eyebrow">Mission debrief · {pr.questTitle ?? 'Practice repo'}</div>
          <h1 className="quest-board-title">{pr.title}</h1>
          <p className="quest-board-intro">
            <span
              className={`pr-badge pr-badge-${pr.state === 'open' ? 'warning' : pr.state === 'merged' ? 'success' : 'muted'}`}
            >
              {stateLabel}
            </span>{' '}
            {pr.repoFullName}#{pr.number} · by @{pr.authorLogin} · {ROLE_LINE[pr.viewerRole]}
          </p>
        </div>
        <a className="admin-button" href={pr.url} target="_blank" rel="noopener noreferrer">
          Open in Gitea ↗
        </a>
      </header>

      <div className="pr-tabs" role="tablist" aria-label="Pull request">
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`pr-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`pr-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className="pr-tab"
            onClick={() => selectTab(t.id)}
            onKeyDown={onTabKeyDown}
          >
            {t.label}
            {t.id === 'files' && Number.isInteger(pr.changedFiles) ? ` (${pr.changedFiles})` : ''}
            {t.id === 'reviews' && drafts.length > 0 ? ` · ${drafts.length} draft` : ''}
          </button>
        ))}
      </div>

      {TABS.map((t) => {
        // Unvisited tabs aren't rendered at all: their data loads the first time they're opened.
        if (!visited.has(t.id) && tab !== t.id) return null;
        return (
          <section
            key={t.id}
            role="tabpanel"
            id={`pr-panel-${t.id}`}
            aria-labelledby={`pr-tab-${t.id}`}
            hidden={tab !== t.id}
            className="pr-panel"
          >
            {t.id === 'overview' && <PrOverview pr={pr} onOpenTab={selectTab} />}
            {t.id === 'commits' && <PrCommits repoFullName={pr.repoFullName} number={pr.number} />}
            {t.id === 'files' && (
              <PrFiles
                repoFullName={pr.repoFullName}
                number={pr.number}
                prUrl={pr.url}
                prAuthor={pr.authorLogin}
                comments={inlineComments}
                onFilesLoaded={setFilePaths}
                onCommentOnFile={pr.canReview ? commentOnFile : null}
                // Replies only while the mission is open (merged/closed debriefs are read-only).
                onReply={pr.canReview ? replyInThread : null}
              />
            )}
            {t.id === 'reviews' && (
              <PrReviews pr={pr} reviews={reviews} drafts={drafts} setDrafts={setDrafts} filePaths={filePaths} />
            )}
          </section>
        );
      })}
    </div>
  );
}

// After an unconfirmed send: is a comment with this text now on this spot? (Text + spot is
// enough to recognise it: the same words on the same line seconds later are this reply.)
async function replyLanded(pr, { path, line, oldLine, body }) {
  try {
    const fresh = commentsByPath(await listPrReviews(pr.repoFullName, pr.number)).get(path) ?? [];
    return fresh.some((c) => (line ? c.line === line : c.oldLine === oldLine) && c.body.trim() === body);
  } catch {
    return false; // can't check: assume not, the message tells them to look first
  }
}

function PrOverview({ pr, onOpenTab }) {
  return (
    <div className="pr-overview">
      <dl className="pr-facts">
        <div>
          <dt>Branch</dt>
          <dd>
            <code>{pr.headRef ?? '?'}</code> → <code>{pr.baseRef ?? '?'}</code>
          </dd>
        </div>
        <div>
          <dt>Changes</dt>
          <dd>
            <span className="pr-add">+{pr.additions ?? 0}</span> <span className="pr-del">−{pr.deletions ?? 0}</span> in{' '}
            {pr.changedFiles ?? 0} {pr.changedFiles === 1 ? 'file' : 'files'}
          </dd>
        </div>
        <div>
          <dt>Reviewers</dt>
          <dd>
            {pr.reviewers.length
              ? pr.reviewers.map((r) => `@${r.login}${r.status === 'completed' ? ' ✓' : ''}`).join(', ')
              : 'none yet'}
          </dd>
        </div>
        {pr.questSlug && (
          <div>
            <dt>Mission</dt>
            <dd>
              <Link to={`/quests/${pr.questSlug}`}>{pr.questTitle}</Link>
            </dd>
          </div>
        )}
      </dl>

      <section aria-labelledby="pr-description" className="pr-card">
        <h2 id="pr-description" className="quest-board-track-title">
          Agent's notes
        </h2>
        {/* Plain text, never HTML: the PR body is written by a student. */}
        {pr.body.trim() ? (
          <p className="pr-text">{pr.body}</p>
        ) : (
          <p className="page-message">No notes from the agent.</p>
        )}
      </section>

      {pr.aiComment && (
        <section aria-labelledby="pr-ai" className="pr-card pr-card-ai">
          <h2 id="pr-ai" className="quest-board-track-title">
            AI review <span className="admin-hint">(advisory: your reviewer has the final say)</span>
          </h2>
          <p className="pr-text">{pr.aiComment.body}</p>
        </section>
      )}

      <div className="admin-actions">
        <button type="button" className="admin-button" onClick={() => onOpenTab('files')}>
          Read the changes
        </button>
        {pr.canReview && (
          <button type="button" className="pr-link-button" onClick={() => onOpenTab('reviews')}>
            {pr.viewerRole === 'author' ? 'Reply to reviewers' : 'Write your debrief'}
          </button>
        )}
      </div>
    </div>
  );
}

function LoadError({ error, onRetry }) {
  const notFound = error?.status === 404 || error?.status === 400;
  return (
    <div className="quest-board">
      <div className="quest-board-status" role="alert">
        {notFound ? (
          <>
            <p>Mission debrief not found.</p>
            <p className="page-message">
              It doesn't exist, or you're not on it: only the agent, their assigned reviewers and mission control can
              open a debrief.
            </p>
            <Link to="/reviews" className="admin-button">
              Back to your reviews
            </Link>
          </>
        ) : (
          <>
            <p>{error?.status === 503 || error?.status === 409 ? error.message : "The debrief couldn't be loaded."}</p>
            <button type="button" className="quest-board-retry" onClick={onRetry}>
              Try again
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default PrReview;
