import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { listPrFiles } from '../../api/client';
import { splitByVisibility } from './inlineComments';

const DiffView = lazy(() => import('./DiffView'));

const PAGE_SIZE = 50;
const OPEN_BY_DEFAULT = 5; // the first few files start expanded; big PRs stay fast
const STATUS_LABEL = { added: 'new', deleted: 'deleted', renamed: 'renamed', modified: 'changed' };

// Files tab: every changed file with its diff, 50 at a time, and the review comments on each
// file shown under the lines they're about. `comments` = Map of path → inline comments.
// `onReply({ path, line | oldLine, body })` posts a reply in a thread (null = read-only).
function PrFiles({ repoFullName, number, prUrl, prAuthor, comments, onFilesLoaded, onCommentOnFile, onReply }) {
  const [files, setFiles] = useState([]);
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState({ totalFiles: 0, hasMore: false });
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    listPrFiles(repoFullName, number, { page, limit: PAGE_SIZE })
      .then((data) => {
        if (cancelled) return;
        setFiles((prev) => (page === 1 ? data.files : [...prev, ...data.files]));
        setMeta({ totalFiles: data.totalFiles, hasMore: data.hasMore });
        setStatus('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err);
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [repoFullName, number, page, attempt]);

  // Tell the review form which paths exist (for its file picker).
  useEffect(() => {
    if (files.length) onFilesLoaded?.(files.map((f) => f.path));
  }, [files, onFilesLoaded]);

  if (status === 'error' && files.length === 0) {
    // 422 = the whole diff is too big for the API: say so and send them to Gitea.
    const tooLarge = error?.status === 422;
    return (
      <div className="quest-board-status" role="alert">
        <p>{tooLarge ? error.message : "The changed files couldn't be loaded."}</p>
        {tooLarge ? (
          <a className="admin-button" href={prUrl} target="_blank" rel="noopener noreferrer">
            Open in Gitea ↗
          </a>
        ) : (
          <button type="button" className="quest-board-retry" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        )}
      </div>
    );
  }
  if (status === 'loading' && files.length === 0) return <p className="quest-board-status">Loading the changes…</p>;
  if (files.length === 0) return <p className="quest-board-status">This pull request changes no files.</p>;

  return (
    <div className="pr-files">
      <p className="page-message">
        {meta.totalFiles} {meta.totalFiles === 1 ? 'file' : 'files'} changed
      </p>
      {files.map((file, i) => (
        <FileDiff
          key={file.path}
          file={file}
          comments={comments?.get(file.path)}
          openByDefault={i < OPEN_BY_DEFAULT}
          onComment={onCommentOnFile}
          prAuthor={prAuthor}
          onReply={onReply}
        />
      ))}
      {meta.hasMore && (
        <button
          type="button"
          className="admin-button"
          disabled={status === 'loading'}
          onClick={() => setPage((p) => p + 1)}
        >
          {status === 'loading' ? 'Loading…' : 'Load more files'}
        </button>
      )}
      {status === 'error' && files.length > 0 && (
        <p className="admin-error" role="alert">
          More files couldn't be loaded. Try again.
        </p>
      )}
    </div>
  );
}

const NO_COMMENTS = [];

function FileDiff({ file, comments = NO_COMMENTS, openByDefault, onComment, prAuthor, onReply }) {
  const [open, setOpen] = useState(openByDefault);
  // Memoized: DiffView re-places its comment rows whenever this array changes identity.
  const { inDiff, elsewhere } = useMemo(
    () => (hasDiff(file) ? splitByVisibility(comments, file.patch) : { inDiff: NO_COMMENTS, elsewhere: comments }),
    [file, comments],
  );
  return (
    <details className="pr-file" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="pr-file-header">
        <span className="pr-file-path">
          {file.oldPath ? `${file.oldPath} → ` : ''}
          {file.path}
        </span>
        <span className={`pr-file-status pr-file-status-${file.status}`}>
          {STATUS_LABEL[file.status] ?? file.status}
        </span>
        <span className="pr-file-counts">
          <span className="pr-add">+{file.additions}</span> <span className="pr-del">−{file.deletions}</span>
        </span>
        {comments.length > 0 && (
          <span className="pr-file-comment-count">
            {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
          </span>
        )}
        {onComment && (
          <button
            type="button"
            className="pr-file-comment"
            onClick={(e) => {
              e.preventDefault(); // don't toggle the <details>
              onComment(file.path);
            }}
            aria-label={`Comment on ${file.path}`}
          >
            Comment
          </button>
        )}
      </summary>
      {/* Only render the diff while open: 100 rendered diffs would freeze the tab. */}
      {open && elsewhere.length > 0 && <OtherComments comments={elsewhere} />}
      {open && (
        <FileBody
          file={file}
          comments={inDiff}
          prAuthor={prAuthor}
          // The thread knows its line; the file adds its path.
          onReply={onReply ? (reply) => onReply({ ...reply, path: file.path }) : null}
        />
      )}
    </details>
  );
}

const hasDiff = (file) => !file.binary && !file.patchTooLarge && Boolean(file.patch?.includes('\n@@'));

// Comments whose line isn't in the current diff (the code moved after new commits, or the diff
// isn't shown): listed above the diff so no feedback silently disappears.
function OtherComments({ comments }) {
  return (
    <div className="pr-other-comments" role="group" aria-label="Comments on lines not shown in this diff">
      <p className="pr-file-note">Comments on lines not shown in this diff:</p>
      <ul className="pr-inline-list">
        {comments.map((c) => (
          <li key={c.id} className="pr-inline">
            <span className="pr-inline-meta">
              @{c.authorLogin} · {c.line ? `line ${c.line}` : c.oldLine ? `removed line ${c.oldLine}` : 'file'}
              {c.outdated ? ' · outdated' : ''}
            </span>
            <p className="pr-text">{c.body}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FileBody({ file, comments, prAuthor, onReply }) {
  if (file.binary) return <p className="pr-file-note">Binary file: not shown.</p>;
  if (file.patchTooLarge) return <p className="pr-file-note">This file's diff is too large to show here.</p>;
  if (!hasDiff(file)) return <p className="pr-file-note">No content changes (renamed or mode change only).</p>;
  return (
    <Suspense fallback={<p className="pr-file-note">Rendering diff…</p>}>
      <DiffView patch={file.patch} comments={comments} prAuthor={prAuthor} onReply={onReply} />
    </Suspense>
  );
}

export default PrFiles;
