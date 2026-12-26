// Admin-only queries: the PR queue, AI-review verdicts and quest graduates.
// PRs are addressed by their natural key (repo full name + PR number), never by internal id.

function makeAdminStore(db) {
  return {
    // Open PRs, oldest first (the one waiting longest is reviewed first).
    async listOpenPullRequests() {
      const { rows } = await db.query(
        `SELECT p.repo_full_name, p.number, p.title, p.html_url, p.author_login, p.review_status, p.opened_at,
                q.slug AS quest_slug, q.title AS quest_title,
                COALESCE(
                  (SELECT array_agg(u.gitea_login ORDER BY ra.assigned_at)
                   FROM review_assignments ra JOIN users u ON u.id = ra.reviewer_user_id
                   WHERE ra.pr_id = p.id AND ra.status <> 'dismissed'),
                  '{}') AS reviewers,
                (SELECT count(*)::int FROM review_comments rc WHERE rc.pr_id = p.id AND rc.author_type = 'ai') AS ai_reviews
         FROM pull_requests p
         LEFT JOIN quests q ON q.id = p.quest_id
         WHERE p.state = 'open'
         ORDER BY p.opened_at, p.id`,
      );
      return rows;
    },

    async findPullRequest(repoFullName, number) {
      const { rows } = await db.query(
        `SELECT id, repo_full_name, number, state, review_status, html_url
         FROM pull_requests WHERE lower(repo_full_name) = lower($1) AND number = $2`,
        [repoFullName, number],
      );
      return rows[0] ?? null;
    },

    // Akshay's judgement of the latest AI review on a PR. This is the eval dataset for the AI
    // reviewer, and it's deliberately separate from the merge: merging records the PR outcome,
    // this records whether the AI comment itself was right. Returns null if there is no AI review.
    async recordAiVerdict({ prId, verdict, editedBody, notes, decidedByUserId }) {
      const { rows } = await db.query(
        `WITH latest AS (
           SELECT id, pr_id FROM review_comments
           WHERE pr_id = $1 AND author_type = 'ai'
           ORDER BY created_at DESC, id DESC
           LIMIT 1
         )
         INSERT INTO feedback_log (review_comment_id, pr_id, verdict, edited_body, notes, decided_by_user_id, decided_at)
         SELECT id, pr_id, $2, $3, $4, $5, now() FROM latest
         ON CONFLICT (review_comment_id) DO UPDATE SET
           verdict            = EXCLUDED.verdict,
           edited_body        = EXCLUDED.edited_body,
           notes              = EXCLUDED.notes,
           decided_by_user_id = EXCLUDED.decided_by_user_id,
           decided_at         = now(),
           updated_at         = now()
         RETURNING verdict, decided_at`,
        [prId, verdict, editedBody ?? null, notes ?? null, decidedByUserId],
      );
      return rows[0] ?? null;
    },

    // Who should be able to see each mission repo: the student (write) and every reviewer still
    // assigned to one of its PRs (read). Used by `npm run gitea:sync-access`.
    async listMissionRepoAccess() {
      const { rows } = await db.query(
        `SELECT e.repo_full_name, u.gitea_login AS student_login,
                COALESCE(
                  (SELECT array_agg(DISTINCT ru.gitea_login ORDER BY ru.gitea_login)
                   FROM pull_requests p
                   JOIN review_assignments ra ON ra.pr_id = p.id
                   JOIN users ru ON ru.id = ra.reviewer_user_id
                   WHERE p.enrollment_id = e.id AND ra.status <> 'dismissed' AND ru.gitea_login IS NOT NULL),
                  '{}') AS reviewer_logins
         FROM quest_enrollments e
         JOIN users u ON u.id = e.user_id
         ORDER BY e.id`,
      );
      return rows;
    },

    // Students who completed a quest = who may review it.
    async listQuestGraduates(slug) {
      const { rows } = await db.query(
        `SELECT u.gitea_login, u.display_name, qc.completed_at,
                (SELECT max(ra.assigned_at) FROM review_assignments ra WHERE ra.reviewer_user_id = u.id) AS last_assigned_at
         FROM quest_completions qc
         JOIN quests q ON q.id = qc.quest_id
         JOIN users u ON u.id = qc.user_id
         WHERE q.slug = $1
         ORDER BY last_assigned_at ASC NULLS FIRST, qc.completed_at`,
        [slug],
      );
      return rows;
    },
  };
}

module.exports = { makeAdminStore };
