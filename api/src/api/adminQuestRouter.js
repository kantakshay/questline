const express = require('express');
const { z } = require('zod');
const { sendData, sendError } = require('../http/respond');
const {
  slugSchema,
  createQuestSchema,
  updateQuestSchema,
  describeIssues,
} = require('../quests/questSchemas');
const { toQuestSummary } = require('./questRouter');

const slugParams = z.object({ slug: slugSchema });

// Admin shapes: the student shape plus the settings an admin manages. Still no `id`:
// even admins address quests by slug.
const toAdminQuestSummary = (q) => ({
  ...toQuestSummary(q),
  templateRepo: q.template_repo,
  sortOrder: q.sort_order,
  isPublished: q.is_published,
});
const toAdminQuestDetail = (q) => ({ ...toAdminQuestSummary(q), briefing: q.briefing });

// Mounted at /api/admin/quests, behind requireAdmin (see apiRouter.js). The frontend
// hiding the admin page is only a convenience; THIS is the real lock.
function createAdminQuestRouter({ questStore }) {
  const router = express.Router();

  // GET /api/admin/quests: every quest, drafts included.
  router.get('/', async (req, res) => {
    const quests = await questStore.listAllQuests();
    return sendData(res, quests.map(toAdminQuestSummary));
  });

  // GET /api/admin/quests/:slug: one quest for the edit form.
  router.get('/:slug', async (req, res) => {
    const params = slugParams.safeParse(req.params);
    if (!params.success) return sendError(res, 400, 'invalid quest slug');
    const quest = await questStore.getQuestBySlug(params.data.slug);
    if (!quest) return sendError(res, 404, 'quest not found');
    return sendData(res, toAdminQuestDetail(quest));
  });

  // POST /api/admin/quests: create a quest. 201 Created, or 409 if the slug is taken.
  router.post('/', async (req, res) => {
    const body = createQuestSchema.safeParse(req.body);
    if (!body.success) return sendError(res, 400, describeIssues(body.error));
    const created = await questStore.createQuest(body.data);
    if (!created) return sendError(res, 409, `a quest with the slug "${body.data.slug}" already exists`);
    return sendData(res, toAdminQuestDetail(created), 201);
  });

  // PATCH /api/admin/quests/:slug: change some fields. The slug itself can't change.
  router.patch('/:slug', async (req, res) => {
    const params = slugParams.safeParse(req.params);
    if (!params.success) return sendError(res, 400, 'invalid quest slug');
    const body = updateQuestSchema.safeParse(req.body);
    if (!body.success) return sendError(res, 400, describeIssues(body.error));
    const updated = await questStore.updateQuest(params.data.slug, body.data);
    if (!updated) return sendError(res, 404, 'quest not found');
    return sendData(res, toAdminQuestDetail(updated));
  });

  return router;
}

module.exports = { createAdminQuestRouter, toAdminQuestSummary, toAdminQuestDetail };
