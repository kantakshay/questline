const express = require('express');
const { z } = require('zod');
const { sendData, sendError } = require('../http/respond');
const { randomToken, hashToken } = require('../auth/tokens');
const { toEnrollment, toProgress, toReviewAssignment, toApiToken } = require('./dto');
const { describeIssues } = require('../quests/questSchemas');

const TOKEN_PREFIX = 'ql_pat_';
const MAX_TOKENS_PER_USER = 10;

const newTokenBody = z.strictObject({ name: z.string().trim().min(1).max(60) });
const tokenIdParams = z.object({ id: z.uuid() });

// "Personal access token": prefix (so leaked tokens are easy to spot by secret scanners,
// like GitHub's ghp_) + 32 random bytes. Only its SHA-256 is stored.
function newApiToken() {
  const token = `${TOKEN_PREFIX}${randomToken(32)}`;
  return { token, tokenHash: hashToken(token), tokenHint: token.slice(-4) };
}

// Mounted at /api/me, behind requireAuth. Everything here is about the signed-in user,
// so there are no user ids in the URLs at all: you can only ever see your own data.
function createMeRouter({ missionStore, userStore, config }) {
  const router = express.Router();

  // GET /api/me/enrollments: "My missions" on the dashboard.
  router.get('/enrollments', async (req, res) => {
    const rows = await missionStore.listEnrollments(req.user.id);
    return sendData(
      res,
      rows.map((row) => toEnrollment(row, config.giteaBaseUrl)),
    );
  });

  // GET /api/me/progress: real stats for the sidebar and dashboard.
  router.get('/progress', async (req, res) => {
    return sendData(res, toProgress(await missionStore.getProgress(req.user.id)));
  });

  // GET /api/me/reviews: PRs you were assigned to review.
  router.get('/reviews', async (req, res) => {
    const rows = await missionStore.listReviewAssignments(req.user.id);
    return sendData(res, rows.map(toReviewAssignment));
  });

  // ---- CLI tokens (M10) ----
  // Managing tokens needs a real browser session: a stolen CLI token must not be able to
  // mint more tokens or hide itself by revoking others.
  const requireSession = (req, res, next) =>
    req.authMethod === 'session' ? next() : sendError(res, 403, 'manage tokens from the Questline website');

  router.get('/tokens', requireSession, async (req, res) => {
    return sendData(res, (await userStore.listApiTokens(req.user.id)).map(toApiToken));
  });

  // The plain token is in this response ONCE. It can't be shown again: we only keep its hash.
  router.post('/tokens', requireSession, async (req, res) => {
    const body = newTokenBody.safeParse(req.body);
    if (!body.success) return sendError(res, 400, describeIssues(body.error));
    const existing = await userStore.listApiTokens(req.user.id);
    if (existing.length >= MAX_TOKENS_PER_USER) {
      return sendError(res, 409, `you already have ${MAX_TOKENS_PER_USER} tokens; revoke one first`);
    }
    const { token, tokenHash, tokenHint } = newApiToken();
    const row = await userStore.createApiToken({
      userId: req.user.id,
      name: body.data.name,
      tokenHash,
      tokenHint,
    });
    return sendData(res, { ...toApiToken(row), token }, 201);
  });

  router.delete('/tokens/:id', requireSession, async (req, res) => {
    const params = tokenIdParams.safeParse(req.params);
    if (!params.success) return sendError(res, 404, 'token not found');
    const revoked = await userStore.revokeApiToken(req.user.id, params.data.id);
    if (!revoked) return sendError(res, 404, 'token not found');
    return res.status(204).end();
  });

  return router;
}

module.exports = { createMeRouter, newApiToken, TOKEN_PREFIX };
