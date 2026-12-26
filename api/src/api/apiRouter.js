const express = require('express');
const { requireSameOrigin, loadSession, requireAuth, requireAdmin } = require('../http/security');
const { sendError } = require('../http/respond');
const { createQuestRouter } = require('./questRouter');
const { createAdminQuestRouter } = require('./adminQuestRouter');
const { createAdminPrRouter } = require('./adminPrRouter');
const { createMeRouter } = require('./meRouter');
const { createPrReviewRouter } = require('./prReviewRouter');

const EXPERIENCE_LEVELS = new Set(['junior', 'senior']);

// Shape sent to the browser. Only fields the frontend needs; never internal columns.
function toPublicUser(u) {
  return {
    id: String(u.id),
    username: u.username,
    displayName: u.display_name,
    email: u.email,
    role: u.role,
    experienceLevel: u.experience_level,
    giteaLogin: u.gitea_login,
    needsOnboarding: !u.experience_level,
  };
}

function createApiRouter({
  config,
  userStore,
  questStore,
  missionStore,
  adminStore,
  giteaApi,
  reconcilePullRequest,
  logger = console,
}) {
  const router = express.Router();
  // 50kb: room for a long mission briefing (up to 10,000 characters, and a character can
  // take up to 4 bytes in UTF-8) while still refusing huge bodies before any route runs.
  router.use(express.json({ limit: '50kb' }));
  router.use(requireSameOrigin(config.frontendUrl));
  router.use(loadSession(userStore));

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: toPublicUser(req.user) });
  });

  // Onboarding: pick junior or senior, once.
  router.patch('/me', requireAuth, async (req, res) => {
    const level = req.body?.experienceLevel;
    if (!EXPERIENCE_LEVELS.has(level)) {
      return res.status(400).json({ error: 'experienceLevel must be "junior" or "senior"' });
    }
    const updated = await userStore.setExperienceLevelIfUnset(req.user.id, level);
    if (!updated) {
      return res.status(409).json({ error: 'experience level is already set; ask an admin to change it' });
    }
    return res.json({ user: toPublicUser(updated) });
  });

  // Your missions, progress, reviews and CLI tokens.
  router.use('/me', requireAuth, createMeRouter({ missionStore, userStore, config }));

  // Every quest route needs a signed-in user.
  router.use(
    '/quests',
    requireAuth,
    createQuestRouter({ questStore, missionStore, giteaApi, config, logger }),
  );

  // Code review of one PR: its author, its assigned reviewers and admins (everyone else 404).
  router.use('/prs', requireAuth, createPrReviewRouter({ missionStore, giteaApi, logger }));

  // Mission control: admins only (401 signed out, 403 for students).
  router.use('/admin/quests', requireAdmin, createAdminQuestRouter({ questStore }));
  router.use(
    '/admin',
    requireAdmin,
    createAdminPrRouter({ adminStore, giteaApi, reconcilePullRequest, logger }),
  );

  // Unknown /api routes: JSON 404 instead of Express's default HTML "Cannot GET" page.
  router.use((req, res) => sendError(res, 404, 'not found'));

  return router;
}

module.exports = { createApiRouter, toPublicUser };
