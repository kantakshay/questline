// Turns Gitea webhook payloads into Questline state changes.
// Each handler returns { status: 'processed' | 'ignored', detail }.

// Review events. Gitea's X-Gitea-Event header uses the SHORT names (pull_request_approved,
// pull_request_rejected, pull_request_comment), while the payload's review.type and the
// webhook settings use the long pull_request_review_* names. Found by testing against a real
// Gitea 1.22: the long-name-only version silently ignored every real review. Accept both.
const REVIEW_EVENT_KINDS = {
  pull_request_approved: 'approve',
  pull_request_review_approved: 'approve',
  pull_request_rejected: 'request_changes',
  pull_request_review_rejected: 'request_changes',
  pull_request_comment: 'comment',
  pull_request_review_comment: 'comment',
};

// Creates or refreshes our copy of the PR and links it to the quest enrollment
// that owns the repo (null for repos that aren't quest repos).
async function syncPullRequest(store, payload) {
  const pr = payload.pull_request;
  const repoFullName = payload.repository.full_name;
  const enrollment = await store.findEnrollmentByRepo(repoFullName);
  const author = await store.findUserByGiteaLogin(pr.user?.login);

  const row = await store.upsertPullRequest({
    giteaPrId: pr.id,
    repoFullName,
    number: pr.number,
    enrollmentId: enrollment?.id ?? null,
    questId: enrollment?.quest_id ?? null,
    authorUserId: author?.id ?? null,
    authorLogin: pr.user?.login ?? 'unknown',
    title: pr.title ?? '',
    body: pr.body ?? '',
    htmlUrl: pr.html_url,
    headRef: pr.head?.ref ?? '',
    headSha: pr.head?.sha ?? '',
    baseRef: pr.base?.ref ?? '',
    openedAt: pr.created_at ?? null,
  });
  return { row, enrollment, author };
}

// M6: who reviews this quest PR? A graduate of the quest (someone whose PR for it was
// merged), or the admin when there is none yet. Junior/senior doesn't matter: having
// completed the mission is what earns review rights.
// Returns side effects to run AFTER the transaction commits, in order:
//   1. give the reviewer READ access (mission repos are private), unless they're the admin,
//      who is a Gitea site admin and sees every repo anyway
//   2. the "Mission debrief started" comment (its @mention links to a PR they can now open)
async function assignReviewer(store, { row, enrollment, author, payload, adminLogin }) {
  if (!enrollment) return []; // not a quest repo: no auto-assignment
  if (await store.hasActiveAssignment(row.id)) return []; // reopened: keep the existing reviewer

  let reviewer = await store.pickGraduateReviewer(enrollment.quest_id, author?.id ?? null);
  let viaFallback = false;
  if (!reviewer) {
    const admin = await store.findAdminUser();
    // The admin never reviews their own PR.
    if (admin && admin.id !== author?.id) {
      reviewer = admin;
      viaFallback = true;
    }
  }
  if (!reviewer) return [];

  const isNew = await store.assignReviewer(row.id, reviewer.id);
  if (!isNew) return [];

  const [owner, name] = payload.repository.full_name.split('/');
  const who = viaFallback
    ? `@${reviewer.gitea_login} (mission control: no graduates of this quest yet)`
    : `@${reviewer.gitea_login} (a graduate of this mission)`;
  const isAdmin = adminLogin && reviewer.gitea_login?.toLowerCase() === adminLogin.toLowerCase();
  const grant =
    reviewer.gitea_login && !isAdmin
      ? // Never the author (pickGraduateReviewer excludes them), so this can't downgrade
        // the student's own 'write' access to 'read'.
        [{ type: 'grantRead', owner, name, login: reviewer.gitea_login }]
      : [];
  return [
    ...grant,
    {
      type: 'comment',
      owner,
      name,
      number: payload.pull_request.number,
      // AI reviewer hook: Phase 2 replaces "pending" with a real advisory review.
      body: `🛰️ **Mission debrief started.** Field reviewer assigned: ${who}.\n\nQuestline AI review: pending.`,
    },
  ];
}

async function handlePullRequest(store, payload, { adminLogin, logger }) {
  const { action } = payload;
  const pr = payload.pull_request;
  const { row, enrollment, author } = await syncPullRequest(store, payload);

  switch (action) {
    case 'opened':
    case 'reopened': {
      await store.updatePullRequest(row.id, {
        state: 'open',
        reviewStatus: 'awaiting_review',
        closedAt: null,
        mergedAt: null,
        mergedByLogin: null,
      });
      if (enrollment) await store.setEnrollmentStatus(enrollment.id, 'in_review');
      const effects = await assignReviewer(store, { row, enrollment, author, payload, adminLogin });
      return { status: 'processed', detail: `PR #${pr.number} queued for review`, effects };
    }

    case 'synchronized':
      // New commits pushed. If a reviewer had asked for changes, put it back in the queue.
      if (row.state === 'open' && row.review_status === 'changes_requested') {
        await store.updatePullRequest(row.id, { reviewStatus: 'awaiting_review' });
        if (enrollment) await store.setEnrollmentStatus(enrollment.id, 'in_review');
      }
      return { status: 'processed', detail: `PR #${pr.number} updated to ${pr.head?.sha}` };

    case 'edited':
      return { status: 'processed', detail: `PR #${pr.number} details refreshed` };

    case 'closed': {
      const headSha = pr.head?.sha ?? row.head_sha;
      if (pr.merged) {
        const mergedBy = pr.merged_by?.login ?? null;
        await store.updatePullRequest(row.id, {
          state: 'merged',
          mergedByLogin: mergedBy,
          mergedAt: pr.merged_at ?? new Date().toISOString(),
          closedAt: pr.closed_at ?? new Date().toISOString(),
        });
        if (enrollment) {
          await store.setEnrollmentStatus(enrollment.id, 'merged');
          // M5: mission complete → XP and graduate status (once, even on redelivery).
          await store.recordCompletion({ enrollmentId: enrollment.id, prId: row.id });
        }
        await store.recordFinalOutcome(row.id, 'merged', headSha);
        if (adminLogin && mergedBy && mergedBy.toLowerCase() !== adminLogin.toLowerCase()) {
          logger.warn(`PR ${payload.repository.full_name}#${pr.number} merged by ${mergedBy}, not the admin`);
        }
        return { status: 'processed', detail: `PR #${pr.number} merged by ${mergedBy}` };
      }
      await store.updatePullRequest(row.id, {
        state: 'closed',
        closedAt: pr.closed_at ?? new Date().toISOString(),
      });
      if (enrollment) await store.setEnrollmentStatus(enrollment.id, 'in_progress');
      await store.recordFinalOutcome(row.id, 'closed_unmerged', headSha);
      return { status: 'processed', detail: `PR #${pr.number} closed without merge` };
    }

    default:
      return { status: 'ignored', detail: `pull_request action "${action}" not handled` };
  }
}

async function handlePullRequestReview(store, event, payload) {
  const type = payload.review?.type;
  const kind =
    (Object.hasOwn(REVIEW_EVENT_KINDS, type) ? REVIEW_EVENT_KINDS[type] : null) ?? REVIEW_EVENT_KINDS[event];
  if (!kind) return { status: 'ignored', detail: `review type "${payload.review?.type}" not handled` };

  const { row, enrollment } = await syncPullRequest(store, payload);
  const reviewerLogin = payload.sender?.login ?? null;
  const reviewer = await store.findUserByGiteaLogin(reviewerLogin);
  // The PR's author replying to feedback ("Fixed!") is part of the conversation, not a review:
  // record it, but don't let it start the review, complete anyone's assignment or set a verdict.
  const authorLogin = payload.pull_request.user?.login;
  const isAuthor = Boolean(
    reviewerLogin && authorLogin && reviewerLogin.toLowerCase() === authorLogin.toLowerCase(),
  );

  await store.insertReviewComment({
    prId: row.id,
    authorUserId: reviewer?.id ?? null,
    authorLogin: reviewerLogin,
    kind: isAuthor ? 'comment' : kind,
    body: payload.review?.content ?? '',
    headSha: payload.pull_request.head?.sha ?? row.head_sha,
  });
  if (isAuthor) return { status: 'processed', detail: `author reply by ${reviewerLogin} on PR #${row.id}` };
  if (reviewer) await store.completeAssignment(row.id, reviewer.id);

  if (row.state === 'open') {
    if (kind === 'approve') {
      await store.updatePullRequest(row.id, { reviewStatus: 'approved' });
    } else if (kind === 'request_changes') {
      await store.updatePullRequest(row.id, { reviewStatus: 'changes_requested' });
      if (enrollment) await store.setEnrollmentStatus(enrollment.id, 'changes_requested');
    } else if (row.review_status === 'awaiting_review') {
      await store.updatePullRequest(row.id, { reviewStatus: 'in_review' });
    }
  }
  return { status: 'processed', detail: `${kind} by ${reviewerLogin} on PR #${row.id}` };
}

async function dispatchGiteaEvent(store, event, payload, options) {
  if (!payload?.pull_request || !payload?.repository?.full_name) {
    return { status: 'ignored', detail: `event "${event}" has no pull request` };
  }
  if (event === 'pull_request') return handlePullRequest(store, payload, options);
  // Object.hasOwn, not `in`: `"constructor" in {}` is true (inherited), hasOwn is not.
  if (Object.hasOwn(REVIEW_EVENT_KINDS, event)) return handlePullRequestReview(store, event, payload);
  return { status: 'ignored', detail: `event "${event}" not handled` };
}

module.exports = { dispatchGiteaEvent, assignReviewer };
