const test = require('node:test');
const assert = require('node:assert/strict');
const { makeQuestStore, EDITABLE_COLUMNS } = require('../src/db/questStore');
const { isValidSlug, SLUG_MAX_LENGTH } = require('../src/quests/slug');
const { starterQuests } = require('../src/db/seeds/starterQuests');

// Fake pg client that records every query instead of running it.
function recordingDb(result = { rows: [] }) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      return result;
    },
  };
}

// ---- questStore ------------------------------------------------------------

test('listPublishedQuests returns only published quests in a stable order, without briefings', async () => {
  const rows = [{ slug: 'first-contact', title: 'First Contact' }];
  const db = recordingDb({ rows });
  const result = await makeQuestStore(db).listPublishedQuests();

  assert.deepEqual(result, rows);
  const { sql } = db.calls[0];
  assert.match(sql, /WHERE is_published/);
  assert.match(sql, /ORDER BY sort_order, id/);
  assert.doesNotMatch(sql, /briefing/, 'the list must not fetch the long briefing');
  assert.doesNotMatch(sql, /template_repo/, 'internal Gitea details stay out of the catalogue');
});

test('getPublishedQuestBySlug passes the slug as a parameter and includes the briefing', async () => {
  const quest = { slug: 'first-contact', briefing: 'Agent, ...' };
  const db = recordingDb({ rows: [quest] });
  const result = await makeQuestStore(db).getPublishedQuestBySlug('first-contact');

  assert.deepEqual(result, quest);
  const { sql, params } = db.calls[0];
  assert.match(sql, /WHERE slug = \$1 AND is_published/);
  assert.match(sql, /briefing/);
  assert.deepEqual(params, ['first-contact']);
});

test('getPublishedQuestBySlug returns null when nothing matches (unknown or unpublished)', async () => {
  assert.equal(await makeQuestStore(recordingDb()).getPublishedQuestBySlug('ghost-quest'), null);
});

test('getPublishedQuestBySlug never puts the slug into the SQL text', async () => {
  const hostile = "x' OR '1'='1";
  const db = recordingDb();
  await makeQuestStore(db).getPublishedQuestBySlug(hostile);
  assert.doesNotMatch(db.calls[0].sql, /OR '1'='1/);
  assert.deepEqual(db.calls[0].params, [hostile]);
});

test('createQuest inserts with every value as a parameter and returns the new row', async () => {
  const saved = { slug: 'agent-dossier', title: 'Agent Dossier' };
  const db = recordingDb({ rows: [saved] });
  const quest = starterQuests[0];
  const row = await makeQuestStore(db).createQuest(quest);

  assert.deepEqual(row, saved);
  const { sql, params } = db.calls[0];
  assert.match(sql, /ON CONFLICT \(slug\) DO NOTHING/);
  assert.doesNotMatch(sql, /DO UPDATE/, 'creating (and re-seeding) must never overwrite an existing quest');
  assert.deepEqual(params, [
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
  ]);
});

test('createQuest returns null when the slug is already taken (no row inserted)', async () => {
  const db = recordingDb({ rows: [] }); // what DO NOTHING ... RETURNING gives on a conflict
  assert.equal(await makeQuestStore(db).createQuest(starterQuests[0]), null);
});

test('listAllQuests includes drafts and admin fields, but not briefings', async () => {
  const db = recordingDb();
  await makeQuestStore(db).listAllQuests();
  const { sql } = db.calls[0];
  assert.doesNotMatch(sql, /WHERE is_published/, 'admins must see drafts too');
  assert.match(sql, /is_published/);
  assert.match(sql, /template_repo/);
  assert.match(sql, /ORDER BY sort_order, id/);
  assert.doesNotMatch(sql, /briefing/);
});

test('getQuestBySlug finds drafts too, with the slug as a parameter', async () => {
  const db = recordingDb({ rows: [{ slug: 'secret-draft' }] });
  assert.deepEqual(await makeQuestStore(db).getQuestBySlug('secret-draft'), { slug: 'secret-draft' });
  assert.doesNotMatch(db.calls[0].sql, /AND is_published/, 'admins can open drafts');
  assert.match(db.calls[0].sql, /WHERE slug = \$1$/);
  assert.deepEqual(db.calls[0].params, ['secret-draft']);
  assert.equal(await makeQuestStore(recordingDb()).getQuestBySlug('ghost'), null);
});

test('updateQuest only sets the given fields, maps names to columns, and parameterizes values', async () => {
  const db = recordingDb({ rows: [{ slug: 'first-contact' }] });
  const row = await makeQuestStore(db).updateQuest('first-contact', {
    title: 'New Title',
    isPublished: false,
  });

  assert.deepEqual(row, { slug: 'first-contact' });
  const { sql, params } = db.calls[0];
  assert.match(sql, /SET title = \$1, is_published = \$2, updated_at = now\(\)/);
  assert.match(sql, /WHERE slug = \$3/);
  assert.deepEqual(params, ['New Title', false, 'first-contact']);
  assert.doesNotMatch(sql, /briefing =/, 'fields that were not sent stay untouched');
});

test('updateQuest ignores keys that are not on the allow-list (they never reach the SQL)', async () => {
  const db = recordingDb({ rows: [{ slug: 'first-contact' }] });
  await makeQuestStore(db).updateQuest('first-contact', {
    xp: 300,
    slug: 'hijacked',
    'id = 1; DROP TABLE quests; --': 'x',
  });
  const { sql, params } = db.calls[0];
  assert.match(sql, /SET xp = \$1, updated_at/);
  assert.doesNotMatch(sql, /DROP|hijacked|slug =\s*\$1/);
  assert.deepEqual(params, [300, 'first-contact']);
});

test('updateQuest returns null for an unknown slug and refuses an empty change set', async () => {
  assert.equal(await makeQuestStore(recordingDb()).updateQuest('ghost', { xp: 1 }), null);
  await assert.rejects(
    () => makeQuestStore(recordingDb()).updateQuest('first-contact', {}),
    /at least one change/,
  );
});

test('EDITABLE_COLUMNS never includes the slug or id', () => {
  assert.equal('slug' in EDITABLE_COLUMNS, false);
  assert.equal('id' in EDITABLE_COLUMNS, false);
});

test('the quest list includes each quest track so the board can group by it', async () => {
  const db = recordingDb();
  await makeQuestStore(db).listPublishedQuests();
  assert.match(db.calls[0].sql, /SELECT slug, title, track,/);
});

// ---- slug rule -------------------------------------------------------------

test('isValidSlug accepts lowercase words joined by single dashes', () => {
  for (const slug of ['first-contact', 'relay-station', 'quest2', 'a', 'mission-01-alpha']) {
    assert.equal(isValidSlug(slug), true, slug);
  }
});

test('isValidSlug rejects anything that is not a clean URL-safe slug', () => {
  const bad = [
    '',
    'First-Contact', // uppercase
    'first contact', // space
    'first--contact', // double dash
    '-first', // leading dash
    'first-', // trailing dash
    'first_contact', // underscore
    '../etc/passwd', // path tricks
    "x' OR '1'='1", // SQL-looking input
    'a'.repeat(SLUG_MAX_LENGTH + 1), // too long
    undefined,
    42,
  ];
  for (const slug of bad) {
    assert.equal(isValidSlug(slug), false, String(slug));
  }
});

// ---- starter quest content -------------------------------------------------
// Catches mistakes in the seed file before they reach the database CHECK constraints.

test('starter quests have unique, valid slugs and values the database will accept', () => {
  const slugs = starterQuests.map((q) => q.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'slugs must be unique');

  for (const q of starterQuests) {
    assert.equal(isValidSlug(q.slug), true, `bad slug: ${q.slug}`);
    assert.ok(q.title.trim(), `${q.slug}: title is empty`);
    assert.ok(q.briefing.trim().length > 50, `${q.slug}: briefing is too short`);
    assert.ok(['beginner', 'intermediate', 'advanced'].includes(q.difficulty), `${q.slug}: bad difficulty`);
    assert.ok(Number.isInteger(q.xp) && q.xp >= 0, `${q.slug}: xp must be a whole number >= 0`);
    assert.equal(q.language, 'javascript', 'v1 is JavaScript only');
    assert.match(q.templateRepo, /^[\w.-]+\/[\w.-]+$/, `${q.slug}: templateRepo must be "owner/name"`);
    assert.equal(typeof q.isPublished, 'boolean');
    assert.ok(['frontend', 'backend'].includes(q.track), `${q.slug}: track must be frontend or backend`);
  }
});

test('starter quests: 3 per track, frontend listed before backend, unique sort order', () => {
  const byTrack = (track) => starterQuests.filter((q) => q.track === track);
  assert.equal(byTrack('frontend').length, 3);
  assert.equal(byTrack('backend').length, 3);

  const maxFrontend = Math.max(...byTrack('frontend').map((q) => q.sortOrder));
  const minBackend = Math.min(...byTrack('backend').map((q) => q.sortOrder));
  assert.ok(maxFrontend < minBackend, 'every frontend quest must sort before every backend quest');

  const orders = starterQuests.map((q) => q.sortOrder);
  assert.equal(new Set(orders).size, orders.length, 'sortOrder values must be unique');
});

test('each track starts with a beginner mission', () => {
  for (const track of ['frontend', 'backend']) {
    const first = starterQuests.filter((q) => q.track === track).sort((a, b) => a.sortOrder - b.sortOrder)[0];
    assert.equal(first.difficulty, 'beginner', `${track} track must open with a beginner mission`);
  }
});
