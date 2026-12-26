const express = require('express');
const { verifyGiteaSignature } = require('./verifySignature');
const { dispatchGiteaEvent } = require('./giteaHandlers');

// POST /webhooks/gitea
// Verifies the signature against the raw body, drops redeliveries, then applies
// the event inside one transaction. If handling fails the transaction (including
// the delivery record) rolls back and we return 500, so a Gitea redelivery retries it.
//
// Side effects in Gitea (e.g. the "reviewer assigned" PR comment) run only AFTER the
// transaction commits. Calling Gitea inside the transaction would hold a DB connection open
// during a slow HTTP call, and a rollback can't un-post a comment. They are best-effort: a
// failed effect is logged, but the event itself is already safely recorded.
// A failed reviewer grant is repaired later: the PR review API grants on demand, and
// `npm run gitea:sync-access` fixes every repo in one go.
const EFFECTS = {
  grantRead: (gitea, e) => gitea.addCollaborator(e.owner, e.name, e.login, 'read'),
  comment: (gitea, e) => gitea.commentOnPullRequest(e.owner, e.name, e.number, e.body),
};

async function runEffects(effects, giteaApi, logger) {
  if (!giteaApi?.isConfigured) return;
  for (const effect of effects ?? []) {
    const run = EFFECTS[effect.type];
    if (!run) continue;
    try {
      await run(giteaApi, effect);
    } catch (err) {
      logger.warn(`Effect ${effect.type} on ${effect.owner}/${effect.name} failed: ${err.message}`);
    }
  }
}

function createGiteaWebhookRouter({
  secret,
  adminLogin,
  withTransaction,
  makeStore,
  giteaApi = null,
  logger = console,
}) {
  const router = express.Router();

  router.post('/', express.raw({ type: () => true, limit: '5mb' }), async (req, res) => {
    if (!secret) {
      logger.error('GITEA_WEBHOOK_SECRET is not set; rejecting webhook');
      return res.status(503).json({ error: 'webhook secret not configured' });
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifyGiteaSignature(rawBody, req.get('X-Gitea-Signature'), secret)) {
      return res.status(401).json({ error: 'invalid signature' });
    }

    const event = req.get('X-Gitea-Event');
    const deliveryId = req.get('X-Gitea-Delivery');
    if (!event || !deliveryId) {
      return res.status(400).json({ error: 'missing X-Gitea-Event or X-Gitea-Delivery header' });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'body is not valid JSON' });
    }

    try {
      const result = await withTransaction(async (db) => {
        const store = makeStore(db);
        const isNew = await store.recordDelivery({
          deliveryId,
          event,
          action: payload.action,
          repoFullName: payload.repository?.full_name,
        });
        if (!isNew) return { status: 'duplicate', detail: `delivery ${deliveryId} already handled` };

        const outcome = await dispatchGiteaEvent(store, event, payload, { adminLogin, logger });
        await store.finishDelivery(deliveryId, outcome.status, outcome.detail);
        return outcome;
      });
      const { effects, ...summary } = result;
      await runEffects(effects, giteaApi, logger);
      return res.status(200).json(summary);
    } catch (err) {
      logger.error(`Gitea webhook ${deliveryId} (${event}) failed:`, err);
      return res.status(500).json({ error: 'failed to process webhook' });
    }
  });

  return router;
}

module.exports = { createGiteaWebhookRouter, runEffects };
