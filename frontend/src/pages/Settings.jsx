import { useEffect, useState } from 'react';
import { createApiToken, listApiTokens, revokeApiToken } from '../api/client';
import CopyCommand from '../components/CopyCommand';
import './QuestBoard.css';
import './pages.css';

const formatDate = (iso) => (iso ? new Date(iso).toLocaleDateString() : 'never');

// M10: personal access tokens for the `questline` CLI. Like a hotel key card: each one opens
// only your room, you can cancel one without changing the others, and the front desk keeps
// only a fingerprint (hash) of it, so a lost token can't be looked up, only revoked.
function Settings() {
  const [status, setStatus] = useState('loading');
  const [tokens, setTokens] = useState([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [created, setCreated] = useState(null); // { name, token }: shown once, never again

  useEffect(() => {
    let cancelled = false;
    listApiTokens()
      .then((data) => {
        if (cancelled) return;
        setTokens(data);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function create(event) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Give the token a name, e.g. "my laptop".');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = await createApiToken(trimmed);
      const { token: secret, ...visible } = token;
      setTokens((list) => [visible, ...list]);
      setCreated({ name: visible.name, token: secret });
      setName('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(token) {
    if (!window.confirm(`Revoke "${token.name}"? Anything using it will be signed out.`)) return;
    setError(null);
    try {
      await revokeApiToken(token.id);
      setTokens((list) => list.filter((t) => t.id !== token.id));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="quest-board">
      <header className="quest-board-header">
        <div className="quest-board-eyebrow">Settings</div>
        <h1 className="quest-board-title">CLI access tokens</h1>
        <p className="quest-board-intro">
          The <code>questline</code> command-line tool signs in with a personal token. Treat it like a password: each
          token works until you revoke it.
        </p>
      </header>

      <form className="admin-form" onSubmit={create}>
        <div className="admin-row">
          <label className="admin-field">
            Token name
            <input value={name} maxLength={60} placeholder="my laptop" onChange={(e) => setName(e.target.value)} />
          </label>
        </div>
        <div className="admin-actions">
          <button type="submit" className="admin-button" disabled={busy}>
            {busy ? 'Creating…' : 'Create token'}
          </button>
        </div>
      </form>

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      {created && (
        <div className="page-secret" role="status">
          <p>
            Token "{created.name}" created. Copy it now: Questline only keeps a fingerprint, so it can't be shown again.
          </p>
          <CopyCommand command={created.token} label="Copy token" />
        </div>
      )}

      {status === 'loading' && <p className="quest-board-status">Loading tokens…</p>}
      {status === 'error' && (
        <p className="quest-board-status" role="alert">
          Tokens couldn't be loaded. Refresh to try again.
        </p>
      )}
      {status === 'ready' && tokens.length === 0 && <p className="quest-board-status">No tokens yet.</p>}
      {status === 'ready' && tokens.length > 0 && (
        <ul className="page-list" aria-label="Your tokens">
          {tokens.map((t) => (
            <li key={t.id} className="page-list-item">
              <div>
                <div className="page-list-title">{t.name}</div>
                <div className="page-list-meta">
                  {t.hint} · created {formatDate(t.createdAt)} · last used {formatDate(t.lastUsedAt)}
                </div>
              </div>
              <button type="button" className="admin-button" onClick={() => revoke(t)} aria-label={`Revoke ${t.name}`}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default Settings;
