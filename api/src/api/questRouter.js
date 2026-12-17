const express = require('express');
const { z } = require('zod');
const { SLUG_PATTERN, SLUG_MAX_LENGTH } = require('../quests/slug');
const { sendData, sendError } = require('../http/respond');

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
function createQuestRouter({ questStore }) {
  const router = express.Router();

  // GET /api/quests: the quest board (published quests only).
  router.get('/', async (req, res) => {
    const quests = await questStore.listPublishedQuests();
    return sendData(res, quests.map(toQuestSummary));
  });

  // GET /api/quests/:slug: one mission briefing.
  router.get('/:slug', async (req, res) => {
    const parsed = slugParams.safeParse(req.params);
    if (!parsed.success) return sendError(res, 400, 'invalid quest slug');

    const quest = await questStore.getPublishedQuestBySlug(parsed.data.slug);
    // Unknown and unpublished look identical: a 403 would reveal that a draft exists.
    if (!quest) return sendError(res, 404, 'quest not found');
    return sendData(res, toQuestDetail(quest));
  });

  return router;
}

module.exports = { createQuestRouter, toQuestSummary, toQuestDetail };
