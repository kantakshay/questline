import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { listQuests } from '../api/client';
import { groupByTrack } from '../quests/tracks';
import './QuestBoard.css';

const DIFFICULTY_LABEL = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};

function QuestCard({ quest }) {
  return (
    <li>
      <Link to={`/quests/${quest.slug}`} className="quest-board-card">
        <span className="quest-board-card-title">{quest.title}</span>
        <span className="quest-board-card-meta">
          <span className={`quest-board-difficulty quest-board-difficulty-${quest.difficulty}`}>
            {DIFFICULTY_LABEL[quest.difficulty] ?? quest.difficulty}
          </span>
          <span className="quest-board-dot">·</span>
          <span>{quest.language}</span>
        </span>
        <span className="quest-board-card-xp">{quest.xp} XP</span>
        <span className="quest-board-card-cta">View briefing →</span>
      </Link>
    </li>
  );
}

function QuestBoard() {
  // loading → ready | error. One status value instead of several booleans.
  const [status, setStatus] = useState('loading');
  const [quests, setQuests] = useState([]);
  // Bumping this re-runs the effect: that's how "Try again" refetches.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    listQuests()
      .then((data) => {
        if (cancelled) return;
        setQuests(data);
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setStatus('error');
      });
    // Cleanup: ignore a slow response that arrives after we left the page or retried.
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="quest-board">
      <header className="quest-board-header">
        <div className="quest-board-eyebrow">Mission control</div>
        <h1 className="quest-board-title">Quest board</h1>
        <p className="quest-board-intro">Pick a mission, clone your repo, ship the code, and get it reviewed.</p>
      </header>

      {status === 'loading' && <p className="quest-board-status">Loading missions…</p>}

      {status === 'error' && (
        <div className="quest-board-status" role="alert">
          <p>We lost contact with mission control. The missions couldn't be loaded.</p>
          <button type="button" className="quest-board-retry" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      {status === 'ready' && quests.length === 0 && (
        <p className="quest-board-status">No missions are open yet. Check back soon, agent.</p>
      )}

      {status === 'ready' &&
        groupByTrack(quests).map((group) => (
          // aria-labelledby gives each section an accessible name ("Frontend track"),
          // so screen readers (and our tests) can find a section by its heading.
          <section key={group.key} className="quest-board-track" aria-labelledby={`track-${group.key}`}>
            <h2 id={`track-${group.key}`} className="quest-board-track-title">
              {group.title}
            </h2>
            {group.intro && <p className="quest-board-track-intro">{group.intro}</p>}
            <ul className="quest-board-grid">
              {group.quests.map((quest) => (
                <QuestCard key={quest.slug} quest={quest} />
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}

export default QuestBoard;
