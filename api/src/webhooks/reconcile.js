// Reconciliation: bring our copy of a PR in line with what Gitea says right now.
//
// Webhooks are "at least once"... in theory. In practice a delivery can be late, or (as seen
// in local testing) Gitea can finish a merge but never send the "closed" event. So after
// Questline merges a PR, and whenever the admin presses "Sync", we fetch the PR from Gitea and
// run it through the SAME handler code the webhook uses. Every step there is idempotent
// (state updates, ON CONFLICT DO NOTHING completions, upserted outcomes), so applying the same
// fact twice (once from here, once from a late webhook) is harmless.
// Analogy: don't just wait for the postman; if a letter is overdue, phone the sender.

const { dispatchGiteaEvent } = require('./giteaHandlers');

function createReconciler({ withTransaction, makeStore, giteaApi, adminLogin, logger = console }) {
  // Returns 'merged' | 'closed' | 'open' | null (PR not found in Gitea).
  return async function reconcilePullRequest(owner, repo, number) {
    const pr = await giteaApi.getPullRequest(owner, repo, number);
    if (!pr) return null;
    if (pr.state !== 'closed') return 'open'; // open PRs are kept fresh by the normal events
    await withTransaction(async (db) =>
      dispatchGiteaEvent(
        makeStore(db),
        'pull_request',
        { action: 'closed', pull_request: pr, repository: { full_name: `${owner}/${repo}` } },
        { adminLogin, logger },
      ),
    );
    return pr.merged ? 'merged' : 'closed';
  };
}

module.exports = { createReconciler };
