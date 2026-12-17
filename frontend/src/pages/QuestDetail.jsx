import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { getQuest } from '../api/client';
import { trackTitle } from '../quests/tracks';
import './QuestBoard.css';
import './QuestDetail.css';

const DIFFICULTY_LABEL = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};

function QuestDetail() {
  // `slug` comes from the URL: /quests/first-contact → { slug: 'first-contact' }.
  const { slug } = useParams();
  // loading → ready | notFound | error
  const [status, setStatus] = useState('loading');
  const [quest, setQuest] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    getQuest(slug)
      .then((data) => {
        if (cancelled) return;
        setQuest(data);
        setStatus('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        // 404 = no such (published) quest; 400 = the URL can't even be a slug. Both mean
        // "this mission doesn't exist" to a student. Anything else is a real failure.
        setStatus(err.status === 404 || err.status === 400 ? 'notFound' : 'error');
      });
    return () => {
      cancelled = true;
    };
    // Re-fetch when the slug in the URL changes, or when the user presses "Try again".
  }, [slug, attempt]);

  const backLink = (
    <Link to="/quests" className="quest-detail-back">
      ← Quest board
    </Link>
  );

  if (status === 'loading') {
    return (
      <div className="quest-board">
        {backLink}
        <p className="quest-board-status">Decrypting mission briefing…</p>
      </div>
    );
  }

  if (status === 'notFound') {
    return (
      <div className="quest-board">
        {backLink}
        <header className="quest-board-header">
          <div className="quest-board-eyebrow">Mission not found</div>
          <h1 className="quest-board-title">No such mission</h1>
          <p className="quest-board-intro">This briefing doesn't exist or has been withdrawn. Pick another from the board.</p>
        </header>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="quest-board">
        {backLink}
        <div className="quest-board-status" role="alert">
          <p>We lost contact with mission control. The briefing couldn't be loaded.</p>
          <button type="button" className="quest-board-retry" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="quest-board">
      {backLink}
      <header className="quest-board-header">
        <div className="quest-board-eyebrow">Mission briefing</div>
        <h1 className="quest-board-title">{quest.title}</h1>
        <div className="quest-board-card-meta">
          <span>{trackTitle(quest.track)}</span>
          <span className="quest-board-dot">·</span>
          <span className={`quest-board-difficulty-${quest.difficulty}`}>
            {DIFFICULTY_LABEL[quest.difficulty] ?? quest.difficulty}
          </span>
          <span className="quest-board-dot">·</span>
          <span>{quest.language}</span>
          <span className="quest-board-dot">·</span>
          <span className="quest-detail-xp">{quest.xp} XP</span>
        </div>
      </header>

      {/* Plain text, shown with its line breaks kept (CSS pre-wrap). React escapes it,
          so a briefing can never inject HTML or scripts. */}
      <article className="quest-detail-briefing">{quest.briefing}</article>

      <div className="quest-detail-actions">
        {/* Enrollment (creating your mission repo) arrives in M3. */}
        <button type="button" className="quest-detail-start" disabled aria-describedby="start-mission-note">
          Start mission
        </button>
        <span id="start-mission-note" className="quest-detail-note">
          Mission launch opens soon: you'll get your own repo to clone.
        </span>
      </div>
    </div>
  );
}

export default QuestDetail;
