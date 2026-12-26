// The SQL itself, against a real Postgres built from the migrations.
// Unit tests prove the app logic with fake stores; these prove the queries do what the fakes pretend.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  skip,
  freshDatabase,
  withTransaction,
  assertTestDatabase,
  insertUser,
  insertQuest,
  insertEnrollment,
  insertPr,
} = require('./helpers');
const { makeStore } = require('../../src/db/store');
const { makeQuestStore } = require('../../src/db/questStore');
const { makeMissionStore } = require('../../src/db/missionStore');
const { makeAdminStore } = require('../../src/db/adminStore');
const { makeUserStore } = require('../../src/db/userStore');
const { hashToken } = require('../../src/auth/tokens');

test('the safety catch refuses to wipe a non-test database', () => {
  assert.throws(() => assertTestDatabase('postgres://u:p@localhost:5432/questline'), /refusing/);
  assert.doesNotThrow(() => assertTestDatabase('postgres://u:p@localhost:5432/questline_test'));
});

test('integration: stores against real Postgres', { skip, concurrency: false }, async (t) => {
  const pool = await freshDatabase();
  t.after(() => pool.end());

  await t.test('createQuest: insert once, a duplicate slug returns null (409 path)', async () => {
    const quests = makeQuestStore(pool);
    const quest = {
      slug: 'signal-boost',
      title: 'Signal Boost',
      briefing: 'Go.',
      language: 'javascript',
      difficulty: 'beginner',
      xp: 120,
      templateRepo: 'questline-templates/signal-boost',
      sortOrder: 5,
      isPublished: false,
      track: 'frontend',
    };
    assert.equal((await quests.createQuest(quest)).slug, 'signal-boost');
    assert.equal(await quests.createQuest({ ...quest, title: 'Other' }), null);
    const updated = await quests.updateQuest('signal-boost', { isPublished: true, xp: 150 });
    assert.equal(updated.is_published, true);
    assert.equal(updated.xp, 150);
    assert.equal(updated.title, 'Signal Boost');
    assert.equal(await quests.updateQuest('ghost', { xp: 1 }), null);
  });

  await t.test('the database itself rejects bad values (last line of defence)', async () => {
    await assert.rejects(() => insertQuest(pool, 'neg-xp', { xp: -1 }), /check constraint/);
    await assert.rejects(
      () =>
        pool.query(`INSERT INTO api_tokens (user_id, name, token_hash, token_hint) VALUES (1, '', 'h', 'x')`),
      /violates/,
    );
  });

  await t.test('recordCompletion awards XP once, even when the merge is applied twice', async () => {
    const userId = await insertUser(pool, 'ravi');
    const questId = await insertQuest(pool, 'agent-dossier', { xp: 100 });
    const enrollmentId = await insertEnrollment(
      pool,
      userId,
      questId,
      'questline-missions/agent-dossier-ravi',
    );
    const prId = await insertPr(pool, {
      repo: 'questline-missions/agent-dossier-ravi',
      enrollmentId,
      questId,
      authorId: userId,
    });

    const first = await withTransaction(pool, (db) => makeStore(db).recordCompletion({ enrollmentId, prId }));
    const second = await withTransaction(pool, (db) =>
      makeStore(db).recordCompletion({ enrollmentId, prId }),
    );
    assert.equal(first, true);
    assert.equal(second, false);

    const progress = await makeMissionStore(pool).getProgress(userId);
    assert.equal(progress.quests_done, 1);
    assert.equal(progress.xp, 100);
    assert.equal(typeof progress.xp, 'number', 'counts are cast to int, not strings');
  });

  await t.test(
    'setEnrollmentStatus keeps the first completed_at when "merged" is applied twice',
    async () => {
      const { rows } = await pool.query(`SELECT id FROM quest_enrollments LIMIT 1`);
      const id = rows[0].id;
      await withTransaction(pool, (db) => makeStore(db).setEnrollmentStatus(id, 'merged'));
      const before = (await pool.query('SELECT completed_at FROM quest_enrollments WHERE id = $1', [id]))
        .rows[0];
      await new Promise((r) => setTimeout(r, 20));
      await withTransaction(pool, (db) => makeStore(db).setEnrollmentStatus(id, 'merged'));
      const after = (await pool.query('SELECT completed_at FROM quest_enrollments WHERE id = $1', [id]))
        .rows[0];
      assert.deepEqual(after.completed_at, before.completed_at);
    },
  );

  await t.test(
    'pickGraduateReviewer: graduates only, never the author, least recently assigned first',
    async () => {
      const questId = (await pool.query(`SELECT id FROM quests WHERE slug = 'agent-dossier'`)).rows[0].id;
      const ravi = (await pool.query(`SELECT id FROM users WHERE gitea_login = 'ravi'`)).rows[0].id;
      const priya = await insertUser(pool, 'priya');
      const arjun = await insertUser(pool, 'arjun');
      await insertUser(pool, 'not-a-graduate');
      for (const u of [priya, arjun]) {
        await pool.query(
          `INSERT INTO quest_completions (user_id, quest_id, xp_awarded, completed_at) VALUES ($1, $2, 100, now())`,
          [u, questId],
        );
      }
      // priya reviewed something recently; arjun never did → arjun goes first.
      const otherPr = await insertPr(pool, { repo: 'x/other', number: 9 });
      await pool.query(`INSERT INTO review_assignments (pr_id, reviewer_user_id) VALUES ($1, $2)`, [
        otherPr,
        priya,
      ]);

      const pick = (authorId) =>
        withTransaction(pool, (db) => makeStore(db).pickGraduateReviewer(questId, authorId));
      assert.equal((await pick(ravi)).gitea_login, 'arjun');
      assert.equal((await pick(arjun)).gitea_login, 'ravi', 'the author is skipped; ravi graduated earlier');
    },
  );

  await t.test('SKIP LOCKED: two simultaneous assignments pick two different graduates', async () => {
    const questId = (await pool.query(`SELECT id FROM quests WHERE slug = 'agent-dossier'`)).rows[0].id;
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      await a.query('BEGIN');
      await b.query('BEGIN');
      const first = await makeStore(a).pickGraduateReviewer(questId, null);
      const second = await makeStore(b).pickGraduateReviewer(questId, null); // a still holds its row lock
      assert.ok(first && second);
      assert.notEqual(first.id, second.id);
    } finally {
      await a.query('ROLLBACK');
      await b.query('ROLLBACK');
      a.release();
      b.release();
    }
  });

  await t.test('assignReviewer is idempotent per PR + reviewer', async () => {
    const prId = (await pool.query(`SELECT id FROM pull_requests WHERE number = 1 LIMIT 1`)).rows[0].id;
    const priya = (await pool.query(`SELECT id FROM users WHERE gitea_login = 'priya'`)).rows[0].id;
    const store = makeStore(pool);
    assert.equal(await store.assignReviewer(prId, priya), true);
    assert.equal(await store.assignReviewer(prId, priya), false);
    assert.equal(await store.hasActiveAssignment(prId), true);
    const reviews = await makeMissionStore(pool).listReviewAssignments(priya);
    assert.ok(reviews.some((r) => r.number === 1 && r.assignment_status === 'assigned'));
  });

  await t.test('insertEnrollment: UNIQUE (user, quest) makes a double click a no-op', async () => {
    const userId = await insertUser(pool, 'dev');
    const questId = (await pool.query(`SELECT id FROM quests WHERE slug = 'agent-dossier'`)).rows[0].id;
    const missions = makeMissionStore(pool);
    const row = { userId, questId, repoFullName: 'questline-missions/agent-dossier-dev', cloneUrl: 'x' };
    const [a, b] = await Promise.all([missions.insertEnrollment(row), missions.insertEnrollment(row)]);
    assert.deepEqual([a, b].sort(), [false, true]);
    const found = await missions.findEnrollmentBySlug(userId, 'agent-dossier');
    assert.equal(found.status, 'in_progress');
    assert.equal((await missions.listEnrollments(userId)).length, 1);
  });

  await t.test(
    'API tokens: lookup by hash stamps last_used_at; revoked tokens stop working; owners only',
    async () => {
      const users = makeUserStore(pool);
      const owner = await insertUser(pool, 'tokenowner');
      const stranger = await insertUser(pool, 'stranger');
      const created = await users.createApiToken({
        userId: owner,
        name: 'cli',
        tokenHash: hashToken('ql_pat_x'),
        tokenHint: 'xxxx',
      });
      assert.match(created.public_id, /^[0-9a-f-]{36}$/);

      const user = await users.findApiTokenUser(hashToken('ql_pat_x'));
      assert.equal(user.gitea_login, 'tokenowner');
      assert.ok((await users.listApiTokens(owner))[0].last_used_at);

      assert.equal(
        await users.revokeApiToken(stranger, created.public_id),
        false,
        "can't revoke someone else's",
      );
      assert.equal(await users.revokeApiToken(owner, created.public_id), true);
      assert.equal(await users.findApiTokenUser(hashToken('ql_pat_x')), null);
      assert.equal((await users.listApiTokens(owner)).length, 0);
    },
  );

  await t.test('admin queue + AI verdict CTE against real tables', async () => {
    const admin = makeAdminStore(pool);
    const queue = await admin.listOpenPullRequests();
    const pr = queue.find((p) => p.number === 1);
    assert.deepEqual(pr.reviewers, ['priya']);
    assert.equal(pr.ai_reviews, 0);

    const found = await admin.findPullRequest('QUESTLINE-MISSIONS/agent-dossier-ravi', 1);
    assert.ok(found, 'repo lookup is case-insensitive');
    assert.equal(
      await admin.recordAiVerdict({ prId: found.id, verdict: 'approved', decidedByUserId: null }),
      null,
    );

    await pool.query(
      `INSERT INTO review_comments (pr_id, author_type, kind, body, head_sha, model, prompt_version)
       VALUES ($1, 'ai', 'comment', 'AI says hi', 'sha1', 'test-model', 'v1')`,
      [found.id],
    );
    const v1 = await admin.recordAiVerdict({
      prId: found.id,
      verdict: 'edited',
      editedBody: 'Better',
      decidedByUserId: null,
    });
    assert.equal(v1.verdict, 'edited');
    const v2 = await admin.recordAiVerdict({ prId: found.id, verdict: 'rejected', decidedByUserId: null });
    assert.equal(v2.verdict, 'rejected');
    const rows = (await pool.query('SELECT verdict FROM feedback_log WHERE pr_id = $1', [found.id])).rows;
    assert.deepEqual(rows, [{ verdict: 'rejected' }], 'one row per AI comment, updated in place');

    const grads = await admin.listQuestGraduates('agent-dossier');
    assert.ok(grads.length >= 2);
  });

  await t.test('findPullRequestForReview: author, active reviewers and latest AI comment', async () => {
    const missions = makeMissionStore(pool);
    const pr = await missions.findPullRequestForReview('Questline-Missions/agent-dossier-ravi', 1);
    const ravi = (await pool.query(`SELECT id FROM users WHERE gitea_login = 'ravi'`)).rows[0].id;
    const arjun = (await pool.query(`SELECT id FROM users WHERE gitea_login = 'arjun'`)).rows[0].id;
    assert.equal(pr.author_user_id, String(ravi));
    assert.equal(pr.quest_slug, 'agent-dossier');
    assert.deepEqual(
      pr.reviewers.map((r) => [r.login, r.status]),
      [['priya', 'assigned']],
    );
    assert.equal(typeof pr.reviewers[0].userId, 'string');
    assert.equal(pr.ai_comment.body, 'AI says hi');

    // A dismissed reviewer loses access: they drop out of the list.
    await pool.query(
      `INSERT INTO review_assignments (pr_id, reviewer_user_id, status) VALUES ($1, $2, 'dismissed')`,
      [pr.id, arjun],
    );
    const again = await missions.findPullRequestForReview('questline-missions/agent-dossier-ravi', 1);
    assert.deepEqual(
      again.reviewers.map((r) => r.login),
      ['priya'],
    );
    assert.equal(await missions.findPullRequestForReview('questline-missions/agent-dossier-ravi', 2), null);
  });

  await t.test("reviews_given counts reviews of OTHER people's PRs, not replies on your own", async () => {
    const ravi = (await pool.query(`SELECT id FROM users WHERE gitea_login = 'ravi'`)).rows[0].id;
    const priya = (await pool.query(`SELECT id FROM users WHERE gitea_login = 'priya'`)).rows[0].id;
    const ownPr = (await pool.query(`SELECT id FROM pull_requests WHERE author_user_id = $1 LIMIT 1`, [ravi]))
      .rows[0].id;
    const insert = (prId, userId, login) =>
      pool.query(
        `INSERT INTO review_comments (pr_id, author_type, author_user_id, author_login, kind, body, head_sha)
         VALUES ($1, 'human', $2, $3, 'comment', 'hi', 'sha')`,
        [prId, userId, login],
      );
    const missions = makeMissionStore(pool);
    const before = (await missions.getProgress(ravi)).reviews_given;
    await insert(ownPr, ravi, 'ravi'); // ravi replying on his own PR
    assert.equal((await missions.getProgress(ravi)).reviews_given, before);
    const priyaBefore = (await missions.getProgress(priya)).reviews_given;
    await insert(ownPr, priya, 'priya'); // priya reviewing ravi's PR
    assert.equal((await missions.getProgress(priya)).reviews_given, priyaBefore + 1);
  });

  await t.test('listMissionRepoAccess: each repo with its student and non-dismissed reviewers', async () => {
    const rows = await makeAdminStore(pool).listMissionRepoAccess();
    const ravi = rows.find((r) => r.repo_full_name === 'questline-missions/agent-dossier-ravi');
    assert.equal(ravi.student_login, 'ravi');
    assert.deepEqual(ravi.reviewer_logins, ['priya'], 'arjun was dismissed: no access');
    const dev = rows.find((r) => r.repo_full_name === 'questline-missions/agent-dossier-dev');
    assert.deepEqual(dev.reviewer_logins, [], 'no PRs yet: just the student');
  });
});
