import { useEffect, useState } from 'react';
import { Route, Routes } from 'react-router';
import TopNav from './components/TopNav';
import Sidebar from './components/Sidebar';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import Onboarding from './pages/Onboarding';
import QuestBoard from './pages/QuestBoard';
import QuestDetail from './pages/QuestDetail';
import NotFound from './pages/NotFound';
import Reviews from './pages/Reviews';
import Settings from './pages/Settings';
import PrReview from './pages/prReview/PrReview';
import AdminQuests from './pages/admin/AdminQuests';
import AdminPrs from './pages/admin/AdminPrs';
import QuestEditor from './pages/admin/QuestEditor';
import { getMe, logout } from './api/client';
import './App.css';

// Reads ?login_error=... set by the backend after a failed sign-in, then removes it from the URL.
function takeLoginError() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('login_error');
  if (code) {
    params.delete('login_error');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }
  return code;
}

function App() {
  // loading → signedOut | ready (needsOnboarding decides which screen) | error
  const [status, setStatus] = useState('loading');
  const [user, setUser] = useState(null);
  const [loginError] = useState(takeLoginError);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((me) => {
        if (cancelled) return;
        setUser(me);
        setStatus('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus(err.status === 401 ? 'signedOut' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleLogout() {
    try {
      await logout();
    } catch {
      // Server unreachable: still sign out in this tab. The session expires server-side anyway.
    }
    setUser(null);
    setStatus('signedOut');
  }

  if (status === 'loading') return <div className="app-status">Loading your quests…</div>;
  if (status === 'error') {
    return <div className="app-status">Can't reach the Questline server. Is the backend running?</div>;
  }
  if (status === 'signedOut') return <Login errorCode={loginError} />;
  if (user.needsOnboarding) return <Onboarding user={user} onDone={setUser} />;

  const isAdmin = user.role === 'admin';

  return (
    <div className="app-shell">
      <TopNav username={user.username} onLogout={handleLogout} />
      <div className="app-body">
        <Sidebar isAdmin={isAdmin} />
        {/* The URL decides which page fills the main area; nav and sidebar stay put. */}
        <Routes>
          <Route path="/" element={<Dashboard username={user.displayName || user.username} />} />
          <Route path="/quests" element={<QuestBoard />} />
          {/* ":slug" is a URL parameter: it matches any one segment, e.g. /quests/first-contact. */}
          <Route path="/quests/:slug" element={<QuestDetail />} />
          <Route path="/reviews" element={<Reviews />} />
          {/* A PR's natural address: repo owner + repo name + PR number. The API decides who may see it. */}
          <Route path="/prs/:owner/:repo/:number" element={<PrReview />} />
          <Route path="/settings" element={<Settings />} />
          {/* Admin pages only exist for admins: a student who types the URL gets "Off the map".
              That is just tidiness; the API's requireAdmin is what actually protects the data. */}
          {isAdmin && <Route path="/admin/quests" element={<AdminQuests />} />}
          {isAdmin && <Route path="/admin/quests/new" element={<QuestEditor />} />}
          {isAdmin && <Route path="/admin/quests/:slug/edit" element={<QuestEditor />} />}
          {isAdmin && <Route path="/admin/prs" element={<AdminPrs />} />}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </div>
    </div>
  );
}

export default App;
