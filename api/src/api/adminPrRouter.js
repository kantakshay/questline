const express = require('express');
const { z } = require('zod');
const { sendData, sendError } = require('../http/respond');
const { slugSchema, describeIssues } = require('../quests/questSchemas');
const { GiteaApiError } = require('../gitea/giteaApi');
// PRs are addressed by repo + number: /api/admin/prs/questline-missions/agent-dossier-ravi/1/merge
const { prParams } = require('./prSchemas');

const verdictBody = z
  .strictObject({
    verdict: z.enum(['approved', 'edited', 'rejected']),
    editedBody: z.string().trim().min(1).max(20_000).optional(),
    notes: z.string().trim().max(2_000).optional(),
  })
  .refine((b) => b.verdict !== 'edited' || b.editedBody, {
    message: 'editedBody is required when the verdict is "edited"',
    path: ['editedBody'],
  });

const toQueueItem = (row) => ({
  repoFullName: row.repo_full_name,
  number: row.number,
  title: row.title,
  url: row.html_url,
  authorLogin: row.author_login,
  reviewStatus: row.review_status,
  openedAt: row.opened_at,
  questSlug: row.quest_slug ?? null,
  questTitle: row.quest_title ?? null,
  reviewers: row.reviewers ?? [],
  aiReviews: row.ai_reviews,
});

// Mounted at /api/admin, behind requireAdmin.
function createAdminPrRouter({ adminStore, giteaApi, reconcilePullRequest, logger = console }) {
  const router = express.Router();

  async function loadPr(req, res) {
    const params = prParams.safeParse(req.params);
    if (!params.success) {
      sendError(res, 400, 'invalid pull request address');
      return null;
    }
    const { owner, repo, number } = params.data;
    const pr = await adminStore.findPullRequest(`${owner}/${repo}`, number);
    if (!pr) {
      sendError(res, 404, 'pull request not found');
      return null;
    }
    return { pr, owner, repo, number };
  }

  // GET /api/admin/prs: open PRs, oldest first.
  router.get('/prs', async (req, res) => {
    return sendData(res, (await adminStore.listOpenPullRequests()).map(toQueueItem));
  });

  // POST /api/admin/prs/:owner/:repo/:number/merge: merge through the Gitea API.
  // The DB is updated by the same handler code as the "closed + merged" webhook, via
  // reconciliation: whatever Gitea answered (OK, error or timeout), we re-read the PR from
  // Gitea and apply what is TRUE. A timeout is "unknown outcome", not "failed": in local
  // testing Gitea merged the PR, then answered 500 after 11s and never sent the webhook.
  router.post('/prs/:owner/:repo/:number/merge', async (req, res) => {
    const found = await loadPr(req, res);
    if (!found) return undefined;
    const { pr, owner, repo, number } = found;
    if (pr.state !== 'open') return sendError(res, 409, `this pull request is already ${pr.state}`);
    if (!giteaApi?.isConfigured) return sendError(res, 503, 'merging is not configured on the server yet');

    let mergeError = null;
    try {
      await giteaApi.mergePullRequest(owner, repo, number);
    } catch (err) {
      if (err instanceof GiteaApiError && [405, 409, 422].includes(err.status)) {
        return sendError(
          res,
          409,
          'Gitea refused the merge (conflicts, or still checking the PR: try again shortly)',
        );
      }
      mergeError = err; // ambiguous: maybe it merged anyway. Check below.
    }

    let outcome = null;
    try {
      outcome = await reconcilePullRequest(owner, repo, number);
    } catch (err) {
      logger.error(`Reconciling ${owner}/${repo}#${number} failed:`, err.message);
    }
    if (outcome === 'merged')
      return sendData(res, { repoFullName: pr.repo_full_name, number, state: 'merged' });
    if (mergeError) {
      logger.error(`Merging ${owner}/${repo}#${number} failed:`, mergeError.message);
      return sendError(res, 502, "Gitea didn't confirm the merge; press Sync in a moment to check");
    }
    // Merge accepted but Gitea hasn't marked it merged yet: the webhook (or Sync) will finish it.
    return sendData(res, { repoFullName: pr.repo_full_name, number, state: 'merging' }, 202);
  });

  // POST /api/admin/prs/:owner/:repo/:number/sync: re-read the PR from Gitea and apply it.
  // The manual "the webhook never came" button.
  router.post('/prs/:owner/:repo/:number/sync', async (req, res) => {
    const found = await loadPr(req, res);
    if (!found) return undefined;
    if (!giteaApi?.isConfigured) return sendError(res, 503, 'Gitea API is not configured on the server');
    try {
      const state = await reconcilePullRequest(found.owner, found.repo, found.number);
      if (!state) return sendError(res, 404, 'Gitea has no such pull request any more');
      return sendData(res, { repoFullName: found.pr.repo_full_name, number: found.number, state });
    } catch (err) {
      logger.error(`Sync of ${found.owner}/${found.repo}#${found.number} failed:`, err.message);
      return sendError(res, 502, "Gitea couldn't be reached; try again");
    }
  });

  // PUT /api/admin/prs/:owner/:repo/:number/ai-verdict: was the AI review right?
  router.put('/prs/:owner/:repo/:number/ai-verdict', async (req, res) => {
    const body = verdictBody.safeParse(req.body);
    if (!body.success) return sendError(res, 400, describeIssues(body.error));
    const found = await loadPr(req, res);
    if (!found) return undefined;
    const saved = await adminStore.recordAiVerdict({
      prId: found.pr.id,
      verdict: body.data.verdict,
      editedBody: body.data.verdict === 'edited' ? body.data.editedBody : null,
      notes: body.data.notes,
      decidedByUserId: req.user.id,
    });
    if (!saved) return sendError(res, 404, 'this pull request has no AI review yet');
    return sendData(res, { verdict: saved.verdict, decidedAt: saved.decided_at });
  });

  // GET /api/admin/quests/:slug/reviewers: graduates who can review this quest.
  router.get('/quests/:slug/reviewers', async (req, res) => {
    const params = z.object({ slug: slugSchema }).safeParse(req.params);
    if (!params.success) return sendError(res, 400, 'invalid quest slug');
    const rows = await adminStore.listQuestGraduates(params.data.slug);
    return sendData(
      res,
      rows.map((r) => ({
        giteaLogin: r.gitea_login,
        displayName: r.display_name,
        completedAt: r.completed_at,
        lastAssignedAt: r.last_assigned_at ?? null,
      })),
    );
  });

  return router;
}

module.exports = { createAdminPrRouter };
