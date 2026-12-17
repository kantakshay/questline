import { Link } from 'react-router';
import './QuestBoard.css';

// Shown for any URL the app doesn't know (the "*" route in App.jsx).
function NotFound() {
  return (
    <div className="quest-board">
      <header className="quest-board-header">
        <div className="quest-board-eyebrow">404</div>
        <h1 className="quest-board-title">Off the map</h1>
        <p className="quest-board-intro">This sector hasn't been charted. Head back to safe ground.</p>
      </header>
      <Link to="/quests" className="quest-board-retry">
        Go to the quest board
      </Link>
    </div>
  );
}

export default NotFound;
