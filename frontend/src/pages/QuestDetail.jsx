import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { getQuest, startMission } from '../api/client';
import { trackTitle } from '../quests/tracks';
import { cloneCommand, missionStatus, REVIEW_STATUS_LABEL, reviewPagePath } from '../missions/status';
import CopyCommand from '../components/CopyCommand';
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
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState(null);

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

  // Start mission: one request; the button is disabled while it runs, and the API is
  // idempotent anyway (a second click would just return the same enrollment).
  async function launch() {
    setLaunching(true);
    setLaunchError(null);
    try {
      const enrollment = await startMission(quest.slug);
      setQuest((q) => ({ ...q, enrollment }));
    } catch (err) {
      setLaunchError(err.message || 'Mission launch failed. Try again.');
    } finally {
      setLaunching(false);
    }
  }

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
          <p className="quest-board-intro">
            This briefing doesn't exist or has been withdrawn. Pick another from the board.
          </p>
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

      {quest.enrollment ? (
        <MissionPanel mission={quest.enrollment} />
      ) : (
        <div className="quest-detail-actions">
          <button
            type="button"
            className="quest-detail-start"
            onClick={launch}
            disabled={launching}
            aria-describedby="start-mission-note"
          >
            {launching ? 'Launching…' : 'Start mission'}
          </button>
          <span id="start-mission-note" className="quest-detail-note">
            Creates your own mission repo on Gitea, ready to clone.
          </span>
        </div>
      )}
      {launchError && (
        <p className="quest-detail-error" role="alert">
          {launchError}
        </p>
      )}
    </div>
  );
}

// Shown once you've started: your repo, the clone command, and how to hand the work in.
function MissionPanel({ mission }) {
  const status = missionStatus(mission.status);
  return (
    <section className="quest-detail-mission" aria-labelledby="your-mission">
      <h2 id="your-mission" className="quest-board-track-title">
        Your mission · <span className={`quest-detail-status quest-detail-status-${status.tone}`}>{status.label}</span>
      </h2>
      <p className="quest-detail-note">
        Your repo:{' '}
        <a href={mission.repoUrl} target="_blank" rel="noopener noreferrer">
          {mission.repoFullName}
        </a>
      </p>
      <CopyCommand command={cloneCommand(mission.cloneUrl)} label="Copy clone command" />
      <p className="quest-detail-note">
        Your repo is classified: only you, your field reviewer and mission control can see it. When Git asks, sign in
        with your Gitea username and password.
      </p>
      <ol className="quest-detail-steps">
        <li>
          Work on a branch: <code>git switch -c mission</code>
        </li>
        <li>
          Commit and push it: <code>git push -u origin mission</code> (<code>main</code> is protected)
        </li>
        <li>Open a pull request into main on Gitea. A field reviewer is assigned automatically.</li>
      </ol>
      {mission.pullRequest && (
        <p className="quest-detail-note">
          <Link to={reviewPagePath(mission.repoFullName, mission.pullRequest.number)}>
            Pull request #{mission.pullRequest.number}
          </Link>{' '}
          · {REVIEW_STATUS_LABEL[mission.pullRequest.reviewStatus] ?? mission.pullRequest.reviewStatus}
        </p>
      )}
    </section>
  );
}

export default QuestDetail;
