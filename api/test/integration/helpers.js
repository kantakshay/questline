// Integration-test helpers: a REAL Postgres, rebuilt from the migrations for every run.
// Runs only when TEST_DATABASE_URL is set (CI sets it; locally see CLAUDE.md), so the normal
// `npm test` stays fast and needs no database.
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || '';
const skip = TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run integration tests';
const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'src', 'db', 'migrations');

// Safety catch: this wipes the schema, so refuse anything that isn't obviously a test DB.
function assertTestDatabase(url) {
  const dbName = new URL(url).pathname.slice(1);
  if (!/test/i.test(dbName))
    throw new Error(`refusing to wipe "${dbName}": the database name must contain "test"`);
}

async function freshDatabase() {
  assertTestDatabase(TEST_DATABASE_URL);
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  for (const file of fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    await pool.query(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }
  return pool;
}

async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Small fixtures.
async function insertUser(db, login, { role = 'student', giteaId } = {}) {
  const { rows } = await db.query(
    `INSERT INTO users (email, username, display_name, gitea_user_id, gitea_login, role, experience_level)
     VALUES ($1, $2, $2, $3, $2, $4, 'junior') RETURNING id`,
    [`${login}@example.invalid`, login, giteaId ?? Math.floor(Math.random() * 1e9), role],
  );
  return rows[0].id;
}

async function insertQuest(db, slug, { xp = 100, published = true } = {}) {
  const { rows } = await db.query(
    `INSERT INTO quests (slug, title, briefing, language, difficulty, xp, template_repo, is_published, track)
     VALUES ($1, $1, 'Go, agent.', 'javascript', 'beginner', $2, $3, $4, 'frontend') RETURNING id`,
    [slug, xp, `questline-templates/${slug}`, published],
  );
  return rows[0].id;
}

async function insertEnrollment(db, userId, questId, repo) {
  const { rows } = await db.query(
    `INSERT INTO quest_enrollments (user_id, quest_id, repo_full_name, clone_url)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [userId, questId, repo, `http://gitea/${repo}.git`],
  );
  return rows[0].id;
}

async function insertPr(
  db,
  { repo, number = 1, enrollmentId = null, questId = null, authorId = null, giteaId },
) {
  const { rows } = await db.query(
    `INSERT INTO pull_requests (gitea_pr_id, repo_full_name, number, enrollment_id, quest_id, author_user_id,
                                author_login, title, html_url, head_ref, head_sha, base_ref)
     VALUES ($1, $2, $3, $4, $5, $6, 'someone', 'PR', 'http://x', 'mission', 'sha1', 'main') RETURNING id`,
    [giteaId ?? Math.floor(Math.random() * 1e9), repo, number, enrollmentId, questId, authorId],
  );
  return rows[0].id;
}

module.exports = {
  skip,
  freshDatabase,
  withTransaction,
  assertTestDatabase,
  insertUser,
  insertQuest,
  insertEnrollment,
  insertPr,
};
