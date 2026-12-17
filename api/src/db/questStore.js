// Quest catalogue SQL. `db` is anything with pg's query(): the pool or a transaction client.

// The list only needs what a quest card shows; the long briefing is left out to keep it small.
const SUMMARY_COLUMNS = 'slug, title, track, language, difficulty, xp';
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, briefing`;

function makeQuestStore(db) {
  return {
    // Published quests in the admin's chosen order. `id` breaks ties so the order is
    // always the same, even when two quests share a sort_order.
    async listPublishedQuests() {
      const { rows } = await db.query(
        `SELECT ${SUMMARY_COLUMNS} FROM quests
         WHERE is_published
         ORDER BY sort_order, id`,
      );
      return rows;
    },

    // Unpublished quests are treated as "not found" so drafts stay invisible to students.
    async getPublishedQuestBySlug(slug) {
      const { rows } = await db.query(
        `SELECT ${DETAIL_COLUMNS} FROM quests
         WHERE slug = $1 AND is_published`,
        [slug],
      );
      return rows[0] ?? null;
    },

    // Used by the seed script: insert a quest, or refresh it if the slug already exists.
    // Safe to run any number of times (idempotent).
    async upsertQuest(quest) {
      const { rows } = await db.query(
        `INSERT INTO quests (slug, title, briefing, language, difficulty, xp, template_repo, sort_order, is_published, track)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (slug) DO UPDATE SET
           title         = EXCLUDED.title,
           briefing      = EXCLUDED.briefing,
           track         = EXCLUDED.track,
           language      = EXCLUDED.language,
           difficulty    = EXCLUDED.difficulty,
           xp            = EXCLUDED.xp,
           template_repo = EXCLUDED.template_repo,
           sort_order    = EXCLUDED.sort_order,
           is_published  = EXCLUDED.is_published,
           updated_at    = now()
         RETURNING id, slug`,
        [
          quest.slug,
          quest.title,
          quest.briefing,
          quest.language,
          quest.difficulty,
          quest.xp,
          quest.templateRepo,
          quest.sortOrder,
          quest.isPublished,
          quest.track,
        ],
      );
      return rows[0];
    },
  };
}

module.exports = { makeQuestStore };
