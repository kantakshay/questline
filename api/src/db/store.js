// Data access used by the webhook handlers. Every method runs on the `db`
// passed in (a transaction client), so a whole webhook is applied atomically.

function makeStore(db) {
  return {
    // Returns true if this delivery is new, false if Gitea is redelivering it.
    async recordDelivery({ deliveryId, event, action, repoFullName }) {
      const { rowCount } = await db.query(
        `INSERT INTO webhook_deliveries (delivery_id, event, action, repo_full_name)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (delivery_id) DO NOTHING`,
        [deliveryId, event, action ?? null, repoFullName ?? null],
      );
      return rowCount === 1;
    },

    async finishDelivery(deliveryId, status, detail) {
      await db.query(
        `UPDATE webhook_deliveries SET status = $2, detail = $3, processed_at = now()
         WHERE delivery_id = $1`,
        [deliveryId, status, detail ?? null],
      );
    },

    async findUserByGiteaLogin(login) {
      if (!login) return null;
      const { rows } = await db.query(
        'SELECT id, role, experience_level FROM users WHERE lower(gitea_login) = lower($1)',
        [login],
      );
      return rows[0] ?? null;
    },

    async findEnrollmentByRepo(repoFullName) {
      const { rows } = await db.query(
        'SELECT id, quest_id, user_id, status FROM quest_enrollments WHERE lower(repo_full_name) = lower($1)',
        [repoFullName],
      );
      return rows[0] ?? null;
    },

    // Inserts the PR or refreshes its descriptive fields. State and review status
    // are changed only through updatePullRequest so out-of-order events can't regress them.
    async upsertPullRequest(pr) {
      const { rows } = await db.query(
        `INSERT INTO pull_requests
           (gitea_pr_id, repo_full_name, number, enrollment_id, quest_id, author_user_id,
            author_login, title, body, html_url, head_ref, head_sha, base_ref, opened_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, COALESCE($14, now()))
         ON CONFLICT (gitea_pr_id) DO UPDATE SET
           enrollment_id  = COALESCE(EXCLUDED.enrollment_id, pull_requests.enrollment_id),
           quest_id       = COALESCE(EXCLUDED.quest_id, pull_requests.quest_id),
           author_user_id = COALESCE(EXCLUDED.author_user_id, pull_requests.author_user_id),
           title = EXCLUDED.title, body = EXCLUDED.body, html_url = EXCLUDED.html_url,
           head_ref = EXCLUDED.head_ref, head_sha = EXCLUDED.head_sha, base_ref = EXCLUDED.base_ref,
           updated_at = now()
         RETURNING id, state, review_status, head_sha`,
        [
          pr.giteaPrId,
          pr.repoFullName,
          pr.number,
          pr.enrollmentId,
          pr.questId,
          pr.authorUserId,
          pr.authorLogin,
          pr.title,
          pr.body,
          pr.htmlUrl,
          pr.headRef,
          pr.headSha,
          pr.baseRef,
          pr.openedAt,
        ],
      );
      return rows[0];
    },

    async updatePullRequest(id, fields) {
      const columns = {
        state: 'state',
        reviewStatus: 'review_status',
        mergedByLogin: 'merged_by_login',
        closedAt: 'closed_at',
        mergedAt: 'merged_at',
      };
      const sets = [];
      const values = [id];
      for (const [key, column] of Object.entries(columns)) {
        if (key in fields) {
          values.push(fields[key]);
          sets.push(`${column} = $${values.length}`);
        }
      }
      if (sets.length === 0) return;
      await db.query(`UPDATE pull_requests SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, values);
    },

    async setEnrollmentStatus(enrollmentId, status) {
      await db.query(
        `UPDATE quest_enrollments
         SET status = $2,
             -- COALESCE keeps the first completion time if the same merge is applied twice
             -- (webhook + reconciliation).
             completed_at = CASE WHEN $2 = 'merged' THEN COALESCE(completed_at, now()) ELSE NULL END
         WHERE id = $1`,
        [enrollmentId, status],
      );
    },

    async insertReviewComment(c) {
      await db.query(
        `INSERT INTO review_comments (pr_id, author_type, author_user_id, author_login, kind, body, head_sha)
         VALUES ($1, 'human', $2, $3, $4, $5, $6)`,
        [c.prId, c.authorUserId, c.authorLogin, c.kind, c.body, c.headSha],
      );
    },

    async completeAssignment(prId, reviewerUserId) {
      await db.query(
        `UPDATE review_assignments SET status = 'completed', completed_at = now()
         WHERE pr_id = $1 AND reviewer_user_id = $2 AND status = 'assigned'`,
        [prId, reviewerUserId],
      );
    },

    // ---- M5: completions ----

    // Merged quest PR → the student completed the quest. ON CONFLICT DO NOTHING makes it
    // idempotent: a redelivered merge event (or a second merged PR for the same quest)
    // never awards XP twice. Returns true only the first time.
    async recordCompletion({ enrollmentId, prId }) {
      const { rowCount } = await db.query(
        `INSERT INTO quest_completions (user_id, quest_id, enrollment_id, pr_id, xp_awarded)
         SELECT e.user_id, e.quest_id, e.id, $2, q.xp
         FROM quest_enrollments e JOIN quests q ON q.id = e.quest_id
         WHERE e.id = $1
         ON CONFLICT (user_id, quest_id) DO NOTHING`,
        [enrollmentId, prId],
      );
      return rowCount === 1;
    },

    // ---- M6: graduated reviewers ----

    // A graduate of the quest (not the author), least recently assigned first; never-assigned
    // graduates come first of all (NULLS FIRST). This spreads reviews fairly.
    // FOR UPDATE OF u SKIP LOCKED: if two PRs are opened at the same moment, the second
    // transaction skips the graduate the first one is busy assigning, instead of both picking
    // the same person (the classic "job queue" pattern).
    async pickGraduateReviewer(questId, authorUserId) {
      const { rows } = await db.query(
        `SELECT u.id, u.gitea_login
         FROM quest_completions qc
         JOIN users u ON u.id = qc.user_id
         WHERE qc.quest_id = $1
           AND u.id IS DISTINCT FROM $2
           AND u.gitea_login IS NOT NULL
         ORDER BY (SELECT max(ra.assigned_at) FROM review_assignments ra WHERE ra.reviewer_user_id = u.id)
                  ASC NULLS FIRST,
                  qc.completed_at, u.id
         LIMIT 1
         FOR UPDATE OF u SKIP LOCKED`,
        [questId, authorUserId],
      );
      return rows[0] ?? null;
    },

    async findAdminUser() {
      const { rows } = await db.query(
        `SELECT id, gitea_login FROM users WHERE role = 'admin' AND gitea_login IS NOT NULL ORDER BY id LIMIT 1`,
      );
      return rows[0] ?? null;
    },

    // Returns true if this is a new assignment (a reopened PR keeps its old reviewer row).
    async assignReviewer(prId, reviewerUserId) {
      const { rowCount } = await db.query(
        `INSERT INTO review_assignments (pr_id, reviewer_user_id)
         VALUES ($1, $2)
         ON CONFLICT (pr_id, reviewer_user_id) DO NOTHING`,
        [prId, reviewerUserId],
      );
      return rowCount === 1;
    },

    async hasActiveAssignment(prId) {
      const { rows } = await db.query(
        `SELECT 1 FROM review_assignments WHERE pr_id = $1 AND status <> 'dismissed' LIMIT 1`,
        [prId],
      );
      return rows.length > 0;
    },

    // When a PR closes, record the outcome against every AI review on it.
    // No-op until the AI reviewer starts writing review_comments rows.
    async recordFinalOutcome(prId, finalOutcome, finalHeadSha) {
      await db.query(
        `INSERT INTO feedback_log (review_comment_id, pr_id, final_outcome, final_head_sha, student_revised)
         SELECT rc.id, rc.pr_id, $2, $3, rc.head_sha <> $3
         FROM review_comments rc
         WHERE rc.pr_id = $1 AND rc.author_type = 'ai'
         ON CONFLICT (review_comment_id) DO UPDATE SET
           final_outcome   = EXCLUDED.final_outcome,
           final_head_sha  = EXCLUDED.final_head_sha,
           student_revised = EXCLUDED.student_revised,
           updated_at      = now()`,
        [prId, finalOutcome, finalHeadSha],
      );
    },
  };
}

module.exports = { makeStore };
