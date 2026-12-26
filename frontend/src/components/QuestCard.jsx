import { Link } from 'react-router';
import CopyCommand from './CopyCommand';
import { cloneCommand, isActive, missionStatus, REVIEW_STATUS_LABEL, reviewPagePath } from '../missions/status';
import './QuestCard.css';

const TONE_COLOR = { accent: 'var(--accent)', warning: 'var(--warning)', success: 'var(--success)' };

// One of *your* missions on the dashboard (an enrollment from GET /api/me/enrollments).
function QuestCard({ mission }) {
  const status = missionStatus(mission.status);
  const color = TONE_COLOR[status.tone];
  const pr = mission.pullRequest;

  return (
    <article className="quest-card" aria-label={mission.questTitle}>
      <div className="quest-card-rail" style={{ background: color }} />

      <div className="quest-card-top">
        <div>
          <div className="quest-card-title-row">
            <span className="quest-card-title">{mission.questTitle}</span>
            <span className="quest-badge" style={{ color, border: `1px solid ${color}` }}>
              {status.label.toUpperCase()}
            </span>
          </div>
          <div className="quest-card-subline">
            <span>{mission.repoFullName}</span>
            <span className="quest-card-dot">·</span>
            <span className="quest-card-difficulty">{mission.difficulty}</span>
            <span className="quest-card-dot">·</span>
            <span>{mission.xp} XP</span>
          </div>
        </div>
      </div>

      {/* Still coding (or fixing feedback): the clone command is what you need most. */}
      {isActive(mission) && <CopyCommand command={cloneCommand(mission.cloneUrl)} label="Copy clone command" />}

      {pr && (
        <div className="quest-card-pr-row">
          <div className="quest-card-pr-info">
            <div className="quest-card-pr-title-row">
              <span className="quest-card-pr-number">PR #{pr.number}</span>
              <span className="quest-pr-badge">
                {pr.state === 'merged'
                  ? 'MERGED'
                  : (REVIEW_STATUS_LABEL[pr.reviewStatus] ?? pr.reviewStatus).toUpperCase()}
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="quest-card-bottom">
        <div className="quest-card-tags">
          <span className="quest-tag">{mission.track}</span>
        </div>
        <div className="quest-card-actions">
          <Link to={`/quests/${mission.questSlug}`} className="quest-btn quest-btn-ghost">
            Briefing
          </Link>
          {pr ? (
            <Link className="quest-btn quest-btn-warning" to={reviewPagePath(mission.repoFullName, pr.number)}>
              Debrief →
            </Link>
          ) : (
            <a className="quest-btn quest-btn-accent" href={mission.repoUrl} target="_blank" rel="noopener noreferrer">
              Open repo →
            </a>
          )}
        </div>
      </div>
    </article>
  );
}

export default QuestCard;
