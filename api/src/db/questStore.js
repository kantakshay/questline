// Quest catalogue SQL. `db` is anything with pg's query(): the pool or a transaction client.

// The list only needs what a quest card shows; the long briefing is left out to keep it small.
const SUMMARY_COLUMNS = 'slug, title, track, language, difficulty, xp';
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, briefing`;
// Admins also see the internal settings they manage.
const ADMIN_SUMMARY_COLUMNS = `${SUMMARY_COLUMNS}, template_repo, sort_order, is_published`;
const ADMIN_DETAIL_COLUMNS = `${ADMIN_SUMMARY_COLUMNS}, briefing`;

// API field name → database column. This allow-list is the ONLY way a field name can end
// up in UPDATE SQL text (column names can't be $n parameters), so nothing from the request
// body is ever pasted into SQL. `slug` is deliberately missing: slugs never change.
const EDITABLE_COLUMNS = {
  title: 'title',
  briefing: 'briefing',
  track: 'track',
  language: 'language',
  difficulty: 'difficulty',
  xp: 'xp',
  templateRepo: 'template_repo',
  sortOrder: 'sort_order',
  isPublished: 'is_published',
};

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

    // Enrollment needs the internal id and template repo, which never go to the browser.
    async getPublishedQuestForEnrollment(slug) {
      const { rows } = await db.query(
        `SELECT id, slug, title, template_repo FROM quests WHERE slug = $1 AND is_published`,
        [slug],
      );
      return rows[0] ?? null;
    },

    // ---- admin (mission control) ----

    // Every quest, drafts included, for the admin list. Still no briefing: it's a list.
    async listAllQuests() {
      const { rows } = await db.query(
        `SELECT ${ADMIN_SUMMARY_COLUMNS} FROM quests
         ORDER BY sort_order, id`,
      );
      return rows;
    },

    // One quest, published or not, for the edit form.
    async getQuestBySlug(slug) {
      const { rows } = await db.query(`SELECT ${ADMIN_DETAIL_COLUMNS} FROM quests WHERE slug = $1`, [slug]);
      return rows[0] ?? null;
    },

    // Insert a new quest. Returns null if the slug is already taken.
    // ON CONFLICT DO NOTHING lets Postgres' UNIQUE(slug) decide atomically: two admins
    // creating the same slug at the same instant can't both "win", and we never have to
    // check-then-insert (which has a race window) or parse error codes.
    // Also used by `npm run seed`: an existing quest is left alone, so re-seeding never
    // overwrites edits made in mission control.
    async createQuest(quest) {
      const { rows } = await db.query(
        `INSERT INTO quests (slug, title, briefing, language, difficulty, xp, template_repo, sort_order, is_published, track)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (slug) DO NOTHING
         RETURNING ${ADMIN_DETAIL_COLUMNS}`,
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
      return rows[0] ?? null;
    },

    // Change some fields of a quest. `changes` uses API names (camelCase); only names in
    // EDITABLE_COLUMNS become SQL, and every value is a $n parameter, never pasted in.
    // Returns null if no quest has that slug.
    async updateQuest(slug, changes) {
      const sets = [];
      const params = [];
      for (const [field, column] of Object.entries(EDITABLE_COLUMNS)) {
        if (changes[field] === undefined) continue;
        params.push(changes[field]);
        sets.push(`${column} = $${params.length}`);
      }
      if (sets.length === 0) throw new Error('updateQuest needs at least one change');
      params.push(slug);
      const { rows } = await db.query(
        `UPDATE quests SET ${sets.join(', ')}, updated_at = now()
         WHERE slug = $${params.length}
         RETURNING ${ADMIN_DETAIL_COLUMNS}`,
        params,
      );
      return rows[0] ?? null;
    },
  };
}

module.exports = { makeQuestStore, EDITABLE_COLUMNS };
