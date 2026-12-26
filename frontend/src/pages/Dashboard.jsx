import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import QuestCard from '../components/QuestCard';
import { getMyProgress, listMyMissions } from '../api/client';
import { isActive } from '../missions/status';
import './Dashboard.css';
import './QuestBoard.css';

const FILTERS = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'active', label: 'In Progress', match: isActive },
  { key: 'in_review', label: 'In Review', match: (m) => m.status === 'in_review' },
  { key: 'merged', label: 'Done', match: (m) => m.status === 'merged' },
];

function StatTile({ label, value, valueColor, sublabel }) {
  return (
    <div className="stat-tile">
      <div className="stat-tile-head">
        <span className="stat-tile-label">{label}</span>
      </div>
      <div className="stat-tile-value" style={{ color: valueColor }}>
        {value}
      </div>
      <div className="stat-tile-sublabel">{sublabel}</div>
    </div>
  );
}

function Dashboard({ username }) {
  const [status, setStatus] = useState('loading');
  const [missions, setMissions] = useState([]);
  const [progress, setProgress] = useState(null);
  const [filter, setFilter] = useState('all');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    // Two independent requests, in parallel: the page waits for the slower one, not the sum.
    Promise.all([listMyMissions(), getMyProgress()])
      .then(([myMissions, myProgress]) => {
        if (cancelled) return;
        setMissions(myMissions);
        setProgress(myProgress);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const shown = missions.filter(FILTERS.find((f) => f.key === filter).match);

  return (
    <div className="dashboard">
      <div className="dashboard-header">
        <div className="dashboard-eyebrow">Overview</div>
        <div className="dashboard-title-row">
          <h1 className="dashboard-title">Dashboard</h1>
          <span className="dashboard-welcome">Welcome back, {username}.</span>
        </div>
      </div>

      {status === 'loading' && <p className="quest-board-status">Loading your missions…</p>}

      {status === 'error' && (
        <div className="quest-board-status" role="alert">
          <p>We lost contact with mission control. Your missions couldn't be loaded.</p>
          <button type="button" className="quest-board-retry" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      {status === 'ready' && (
        <>
          <div className="stat-grid">
            <StatTile
              label="Active"
              value={missions.filter(isActive).length}
              valueColor="var(--accent)"
              sublabel="missions in progress"
            />
            <StatTile
              label="Completed"
              value={progress.questsDone}
              valueColor="var(--success)"
              sublabel={`${progress.xp} XP earned`}
            />
            <StatTile
              label="To Review"
              value={progress.reviewsWaiting}
              valueColor="var(--warning)"
              sublabel="peer PRs waiting for you"
            />
          </div>

          <div className="section-header">
            <h2 className="section-title">My Missions</h2>
            <div className="filter-tabs">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className={`filter-tab${filter === f.key ? ' active' : ''}`}
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {missions.length === 0 ? (
            <p className="quest-board-status">
              No missions yet, agent.{' '}
              <Link to="/quests" className="dashboard-link">
                Pick your first one from the Quest board →
              </Link>
            </p>
          ) : shown.length === 0 ? (
            <p className="quest-board-status">Nothing here right now.</p>
          ) : (
            <div className="quest-list">
              {shown.map((mission) => (
                <QuestCard key={mission.questSlug} mission={mission} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default Dashboard;
