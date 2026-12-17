import { NavLink } from 'react-router';
import './Sidebar.css';

// Items with `to` are real pages; the rest arrive in later milestones.
const NAV_ITEMS = [
  { key: 'dashboard', label: 'Dashboard', to: '/' },
  { key: 'quests', label: 'Quest board', to: '/quests' },
  { key: 'review-queue', label: 'Review Queue' },
  { key: 'profile', label: 'Profile' },
];

function ProgressRow({ label, value, max, color, showFraction }) {
  const pct = Math.round((value / max) * 100);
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

function Sidebar({ progress }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-nav">
        <div className="sidebar-label">Navigation</div>
        {NAV_ITEMS.map((item) =>
          item.to ? (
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
          ) : (
            <div key={item.key} className="sidebar-item sidebar-item-soon" aria-disabled="true">
              <span className="sidebar-item-label">{item.label}</span>
              <span className="sidebar-item-soon-tag">soon</span>
            </div>
          ),
        )}
      </div>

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
          <ProgressRow label="PRs merged" value={progress.prsMerged} max={progress.questsTotal} color="var(--success)" />
          <ProgressRow label="Reviews given" value={progress.reviewsGiven} max={progress.questsTotal} color="#a78bfa" />
        </div>
      </div>
    </aside>
  );
}

export default Sidebar;
