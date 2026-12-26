import { useState } from 'react';
import { REVIEW_STATE_LABEL } from './inlineComments';

const REPLY_MAX = 5_000; // same limit as an inline comment in the API

// The review comments on one line of a diff, plus a Reply box. Rendered by DiffView (through a
// portal) inside a table row under that line. A reply is posted as a COMMENT on the same line,
// which Gitea files in the same conversation, so it shows up here after the reviews reload.
function CommentThread({ comments, line, oldLine, prAuthor, onReply }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const where = line ? `line ${line}` : `removed line ${oldLine}`;

  async function send(e) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return setError('Write a reply first.');
    if (body.length > REPLY_MAX) return setError(`Keep replies under ${REPLY_MAX.toLocaleString()} characters.`);
    setSending(true);
    setError(null);
    try {
      await onReply({ line, oldLine, body });
      setText('');
      setOpen(false);
    } catch (err) {
      setError(err.message); // keep the text: never lose what someone wrote
    } finally {
      setSending(false);
    }
    return undefined;
  }

  return (
    <div className="pr-inline-thread" role="group" aria-label={`Review comments on ${where}`}>
      {comments.map((c) => {
        const isAuthor = prAuthor && c.authorLogin.toLowerCase() === prAuthor.toLowerCase();
        const meta = [
          `@${c.authorLogin}${isAuthor ? ' (author)' : ''}`,
          REVIEW_STATE_LABEL[c.reviewState] ?? c.reviewState,
          c.outdated ? 'outdated' : null,
        ];
        return (
          <div key={c.id} className="pr-inline-comment">
            <div className="pr-inline-meta">{meta.filter(Boolean).join(' · ')}</div>
            <p className="pr-text">{c.body}</p>
          </div>
        );
      })}

      {onReply &&
        (open ? (
          <form className="pr-reply-form" onSubmit={send} aria-label={`Reply on ${where}`} noValidate>
            <textarea
              aria-label="Your reply"
              rows={3}
              maxLength={REPLY_MAX}
              value={text}
              autoFocus
              onChange={(e) => setText(e.target.value)}
            />
            <div className="admin-actions">
              <button type="submit" className="admin-button" disabled={sending}>
                {sending ? 'Sending…' : 'Send reply'}
              </button>
              <button
                type="button"
                className="pr-link-button"
                disabled={sending}
                onClick={() => {
                  setOpen(false);
                  setError(null);
                }}
              >
                Cancel
              </button>
            </div>
            {error && (
              <p className="admin-error" role="alert">
                {error}
              </p>
            )}
          </form>
        ) : (
          <button type="button" className="pr-link-button pr-reply-open" onClick={() => setOpen(true)}>
            Reply
          </button>
        ))}
    </div>
  );
}

export default CommentThread;
