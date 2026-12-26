const express = require('express');
const { z } = require('zod');
const { SLUG_PATTERN, SLUG_MAX_LENGTH } = require('../quests/slug');
const { sendData, sendError } = require('../http/respond');
const { startMission, MissionError } = require('../quests/startMission');
const { toEnrollment } = require('./dto');

// zod checks untrusted input at the door: anything that isn't a well-formed slug
// gets a 400 before it reaches the database.
const slugParams = z.object({
  slug: z.string().max(SLUG_MAX_LENGTH).regex(SLUG_PATTERN),
});

// Shapes sent to the browser: only the fields the frontend needs, never internal columns
// (id, template_repo, is_published...), even if the store returns more one day.
const toQuestSummary = (q) => ({
  slug: q.slug,
  title: q.title,
  track: q.track,
  language: q.language,
  difficulty: q.difficulty,
  xp: q.xp,
});
const toQuestDetail = (q) => ({ ...toQuestSummary(q), briefing: q.briefing });

// Mounted at /api/quests, behind requireAuth (see apiRouter.js).
function createQuestRouter({ questStore, missionStore, giteaApi, config, logger = console }) {
  const router = express.Router();

  // GET /api/quests: the quest board (published quests only).
  router.get('/', async (req, res) => {
    const quests = await questStore.listPublishedQuests();
    return sendData(res, quests.map(toQuestSummary));
  });

  // GET /api/quests/:slug: one mission briefing, plus *your* enrollment in it (or null),
  // so the page knows whether to show "Start mission" or your clone command.
  router.get('/:slug', async (req, res) => {
    const parsed = slugParams.safeParse(req.params);
    if (!parsed.success) return sendError(res, 400, 'invalid quest slug');

    const quest = await questStore.getPublishedQuestBySlug(parsed.data.slug);
    // Unknown and unpublished look identical: a 403 would reveal that a draft exists.
    if (!quest) return sendError(res, 404, 'quest not found');
    const enrollment = missionStore ? await missionStore.findEnrollmentBySlug(req.user.id, quest.slug) : null;
    return sendData(res, {
      ...toQuestDetail(quest),
      enrollment: enrollment ? toEnrollment(enrollment, config.giteaBaseUrl) : null,
    });
  });

  // POST /api/quests/:slug/enroll: start the mission (creates your repo). 201 the first time,
  // 200 with the same enrollment on every repeat: safe to retry or double-click.
  router.post('/:slug/enroll', async (req, res) => {
    const parsed = slugParams.safeParse(req.params);
    if (!parsed.success) return sendError(res, 400, 'invalid quest slug');
    try {
      const { enrollment, created } = await startMission({
        user: req.user,
        slug: parsed.data.slug,
        questStore,
        missionStore,
        giteaApi,
        config,
        logger,
      });
      return sendData(res, toEnrollment(enrollment, config.giteaBaseUrl), created ? 201 : 200);
    } catch (err) {
      if (err instanceof MissionError) return sendError(res, err.status, err.message);
      throw err;
    }
  });

  return router;
}

module.exports = { createQuestRouter, toQuestSummary, toQuestDetail };
