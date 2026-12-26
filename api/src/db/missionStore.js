// A student's missions: enrollments (one Gitea repo per student per quest), progress stats,
// and the reviews assigned to them. `db` is the pool (each call is one statement).

const ENROLLMENT_COLUMNS = `
  q.slug AS quest_slug, q.title AS quest_title, q.track, q.difficulty, q.xp,
  e.status, e.repo_full_name, e.clone_url, e.started_at, e.completed_at`;

// The newest PR of each enrollment, for "My missions" (LATERAL = a sub-query per row).
const LATEST_PR = `
  LEFT JOIN LATERAL (
    SELECT p.number, p.html_url, p.state, p.review_status
    FROM pull_requests p
    WHERE p.enrollment_id = e.id
    ORDER BY p.opened_at DESC, p.id DESC
    LIMIT 1
  ) pr ON true`;

function makeMissionStore(db) {
  return {
    async findEnrollment(userId, questId) {
      const { rows } = await db.query(
        `SELECT ${ENROLLMENT_COLUMNS}
         FROM quest_enrollments e JOIN quests q ON q.id = e.quest_id
         WHERE e.user_id = $1 AND e.quest_id = $2`,
        [userId, questId],
      );
      return rows[0] ?? null;
    },

    async findEnrollmentBySlug(userId, slug) {
      const { rows } = await db.query(
        `SELECT ${ENROLLMENT_COLUMNS}
         FROM quest_enrollments e JOIN quests q ON q.id = e.quest_id
         WHERE e.user_id = $1 AND q.slug = $2`,
        [userId, slug],
      );
      return rows[0] ?? null;
    },

    // Returns false if this student is already enrolled (UNIQUE (user_id, quest_id) decides,
    // so a double-click can't create two enrollments).
    async insertEnrollment({ userId, questId, repoFullName, cloneUrl }) {
      const { rowCount } = await db.query(
        `INSERT INTO quest_enrollments (user_id, quest_id, repo_full_name, clone_url)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, quest_id) DO NOTHING`,
        [userId, questId, repoFullName, cloneUrl],
      );
      return rowCount === 1;
    },

    async listEnrollments(userId) {
      const { rows } = await db.query(
        `SELECT ${ENROLLMENT_COLUMNS},
                pr.number AS pr_number, pr.html_url AS pr_url, pr.state AS pr_state, pr.review_status AS pr_review_status
         FROM quest_enrollments e JOIN quests q ON q.id = e.quest_id
         ${LATEST_PR}
         WHERE e.user_id = $1
         ORDER BY e.started_at DESC, e.id DESC`,
        [userId],
      );
      return rows;
    },

    // Sidebar + dashboard numbers, all from real data in one round trip.
    // count(*) returns BIGINT, which pg hands back as a string: cast to int.
    async getProgress(userId) {
      const { rows } = await db.query(
        `SELECT
           (SELECT count(*)::int FROM quest_completions WHERE user_id = $1)                         AS quests_done,
           (SELECT count(*)::int FROM quests WHERE is_published)                                    AS quests_total,
           (SELECT COALESCE(sum(xp_awarded), 0)::int FROM quest_completions WHERE user_id = $1)    AS xp,
           (SELECT count(*)::int FROM pull_requests WHERE author_user_id = $1 AND state = 'merged') AS prs_merged,
           -- Reviews of OTHER people's PRs: replies on your own PR aren't reviews you gave.
           (SELECT count(DISTINCT rc.pr_id)::int FROM review_comments rc
              JOIN pull_requests p ON p.id = rc.pr_id
              WHERE rc.author_user_id = $1 AND rc.author_type = 'human'
                AND p.author_user_id IS DISTINCT FROM $1)                                           AS reviews_given,
           (SELECT count(*)::int FROM review_assignments
              WHERE reviewer_user_id = $1 AND status = 'assigned')                                  AS reviews_waiting`,
        [userId],
      );
      return rows[0];
    },

    // One PR plus everything needed to decide who may see it: the author, the reviewers who
    // are (or were) assigned (dismissed ones lose access), and the latest AI review comment.
    // json_agg keeps it to one row; ids are cast to text so they compare like pg's BIGINT strings.
    async findPullRequestForReview(repoFullName, number) {
      const { rows } = await db.query(
        `SELECT p.id, p.repo_full_name, p.number, p.title, p.html_url, p.state, p.review_status,
                p.author_user_id::text AS author_user_id, p.author_login,
                q.slug AS quest_slug, q.title AS quest_title,
                COALESCE(
                  (SELECT json_agg(json_build_object(
                            'userId', ra.reviewer_user_id::text, 'login', u.gitea_login, 'status', ra.status)
                          ORDER BY ra.assigned_at)
                   FROM review_assignments ra JOIN users u ON u.id = ra.reviewer_user_id
                   WHERE ra.pr_id = p.id AND ra.status <> 'dismissed'),
                  '[]'::json) AS reviewers,
                (SELECT json_build_object('body', rc.body, 'model', rc.model, 'createdAt', rc.created_at)
                 FROM review_comments rc
                 WHERE rc.pr_id = p.id AND rc.author_type = 'ai'
                 ORDER BY rc.created_at DESC, rc.id DESC
                 LIMIT 1) AS ai_comment
         FROM pull_requests p
         LEFT JOIN quests q ON q.id = p.quest_id
         WHERE lower(p.repo_full_name) = lower($1) AND p.number = $2`,
        [repoFullName, number],
      );
      return rows[0] ?? null;
    },

    // PRs this user was asked to review (M6), newest first.
    async listReviewAssignments(userId) {
      const { rows } = await db.query(
        `SELECT ra.status AS assignment_status, ra.assigned_at, ra.completed_at,
                p.repo_full_name, p.number, p.title, p.html_url, p.author_login, p.state, p.review_status,
                q.slug AS quest_slug, q.title AS quest_title
         FROM review_assignments ra
         JOIN pull_requests p ON p.id = ra.pr_id
         LEFT JOIN quests q ON q.id = p.quest_id
         WHERE ra.reviewer_user_id = $1
         ORDER BY (ra.status = 'assigned') DESC, ra.assigned_at DESC`,
        [userId],
      );
      return rows;
    },
  };
}

module.exports = { makeMissionStore };
