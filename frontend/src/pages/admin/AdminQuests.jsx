import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { listAdminQuests } from '../../api/client';
import { trackTitle } from '../../quests/tracks';
import '../QuestBoard.css';
import './Admin.css';

// Mission control: every quest, drafts included. Only routed for admins (App.jsx), and
// the API refuses non-admins anyway, so hiding it here is convenience, not security.
function AdminQuests() {
  const [status, setStatus] = useState('loading');
  const [quests, setQuests] = useState([]);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    listAdminQuests()
      .then((data) => {
        if (cancelled) return;
        setQuests(data);
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="quest-board">
      <header className="quest-board-header admin-header">
        <div>
          <div className="quest-board-eyebrow">Admin</div>
          <h1 className="quest-board-title">Mission control</h1>
          <p className="quest-board-intro">Write new missions, edit briefings, and decide what agents can see.</p>
        </div>
        <Link to="/admin/quests/new" className="admin-button">
          + New mission
        </Link>
      </header>

      {status === 'loading' && <p className="quest-board-status">Loading missions…</p>}

      {status === 'error' && (
        <div className="quest-board-status" role="alert">
          <p>Mission control is offline. The missions couldn't be loaded.</p>
          <button type="button" className="quest-board-retry" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      {status === 'ready' && quests.length === 0 && (
        <p className="quest-board-status">No missions yet. Write the first one.</p>
      )}

      {status === 'ready' && quests.length > 0 && (
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Mission</th>
              <th scope="col">Track</th>
              <th scope="col">Difficulty</th>
              <th scope="col">XP</th>
              <th scope="col">Order</th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {quests.map((quest) => (
              <tr key={quest.slug}>
                <td>
                  <div className="admin-table-title">{quest.title}</div>
                  <div className="admin-table-slug">{quest.slug}</div>
                </td>
                <td>{trackTitle(quest.track)}</td>
                <td>{quest.difficulty}</td>
                <td>{quest.xp}</td>
                <td>{quest.sortOrder}</td>
                <td>
                  <span className={`admin-badge ${quest.isPublished ? 'admin-badge-live' : 'admin-badge-draft'}`}>
                    {quest.isPublished ? 'Live' : 'Draft'}
                  </span>
                </td>
                <td>
                  <Link to={`/admin/quests/${quest.slug}/edit`} aria-label={`Edit ${quest.title}`}>
                    Edit
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default AdminQuests;
