import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { getMyProgress } from '../api/client';
import './Sidebar.css';

const NAV_ITEMS = [
  { key: 'dashboard', label: 'Dashboard', to: '/' },
  { key: 'quests', label: 'Quest board', to: '/quests' },
  { key: 'reviews', label: 'Reviews', to: '/reviews' },
  { key: 'settings', label: 'Settings', to: '/settings' },
];

// Shown only to admins. Hiding a link is not security: the API checks the role.
const ADMIN_ITEMS = [
  { key: 'mission-control', label: 'Mission control', to: '/admin/quests' },
  { key: 'pr-queue', label: 'PR queue', to: '/admin/prs' },
];

function ProgressRow({ label, value, max, color, showFraction }) {
  // max can be 0 (no published quests yet): avoid NaN% widths.
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="progress-row">
      <div className="progress-row-labels">
        <span>{label}</span>
        <span className="progress-row-value">{showFraction ? `${value} / ${max}` : value}</span>
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

function Sidebar({ isAdmin = false }) {
  const items = isAdmin ? [...NAV_ITEMS, ...ADMIN_ITEMS] : NAV_ITEMS;
  const { pathname } = useLocation();
  const [progress, setProgress] = useState(null);

  // Re-fetch on every page change, so starting or finishing a mission shows up without a reload.
  useEffect(() => {
    let cancelled = false;
    getMyProgress()
      .then((data) => {
        if (!cancelled) setProgress(data);
      })
      .catch(() => {
        // The sidebar is a bonus: if progress can't load, keep the last numbers (or none).
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  return (
    <aside className="sidebar">
      <div className="sidebar-nav">
        <div className="sidebar-label">Navigation</div>
        {items.map((item) => (
          // NavLink knows the current URL and marks the matching item active.
          // `end` stops "/" from also matching "/quests".
          <NavLink
            key={item.key}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) => `sidebar-item${isActive ? ' active' : ''}`}
          >
            <span className="sidebar-item-label">{item.label}</span>
          </NavLink>
        ))}
      </div>

      {progress && (
        <div className="sidebar-progress-wrap">
          <div className="sidebar-progress-card">
            <div className="sidebar-label">Your Progress</div>
            <ProgressRow
              label="Quests done"
              value={progress.questsDone}
              max={progress.questsTotal}
              color="var(--accent)"
              showFraction
            />
            <ProgressRow
              label="PRs merged"
              value={progress.prsMerged}
              max={progress.questsTotal}
              color="var(--success)"
            />
            <ProgressRow
              label="Reviews given"
              value={progress.reviewsGiven}
              max={progress.questsTotal}
              color="#a78bfa"
            />
            <div className="progress-row-labels">
              <span>XP earned</span>
              <span className="progress-row-value">{progress.xp}</span>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

export default Sidebar;
