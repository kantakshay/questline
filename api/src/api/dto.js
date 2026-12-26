// Shapes sent to the browser for missions, progress and reviews. Only what the UI needs:
// no internal ids, ever.

const toEnrollment = (row, giteaBaseUrl) => ({
  questSlug: row.quest_slug,
  questTitle: row.quest_title,
  track: row.track,
  difficulty: row.difficulty,
  xp: row.xp,
  status: row.status,
  repoFullName: row.repo_full_name,
  repoUrl: `${giteaBaseUrl}/${row.repo_full_name}`,
  cloneUrl: row.clone_url,
  startedAt: row.started_at,
  completedAt: row.completed_at ?? null,
  pullRequest: row.pr_number
    ? { number: row.pr_number, url: row.pr_url, state: row.pr_state, reviewStatus: row.pr_review_status }
    : null,
});

const toProgress = (row) => ({
  questsDone: row.quests_done,
  questsTotal: row.quests_total,
  xp: row.xp,
  prsMerged: row.prs_merged,
  reviewsGiven: row.reviews_given,
  reviewsWaiting: row.reviews_waiting,
});

const toReviewAssignment = (row) => ({
  status: row.assignment_status,
  assignedAt: row.assigned_at,
  completedAt: row.completed_at ?? null,
  repoFullName: row.repo_full_name,
  number: row.number,
  title: row.title,
  url: row.html_url,
  authorLogin: row.author_login,
  prState: row.state,
  reviewStatus: row.review_status,
  questSlug: row.quest_slug ?? null,
  questTitle: row.quest_title ?? null,
});

const toApiToken = (row) => ({
  id: row.public_id,
  name: row.name,
  hint: `ql_pat_…${row.token_hint}`,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at ?? null,
});

module.exports = { toEnrollment, toProgress, toReviewAssignment, toApiToken };
