// Loads the starter quests into the database: `npm run seed`.
// Insert-only: a quest whose slug already exists is skipped, never overwritten, because
// from M2 quests are edited in mission control and the seed must not undo those edits.
// Safe to run any number of times (idempotent).
// All quests are written in one transaction: either every new quest is saved, or none is.
const { pool, withTransaction } = require('../pool');
const { makeQuestStore } = require('../questStore');
const { starterQuests } = require('../seeds/starterQuests');

async function seed() {
  await withTransaction(async (db) => {
    const quests = makeQuestStore(db);
    for (const quest of starterQuests) {
      const created = await quests.createQuest(quest);
      console.log(created ? `Created quest "${quest.slug}"` : `Skipped "${quest.slug}" (already exists)`);
    }
  });
}

seed()
  .then(() => console.log('Seed complete.'))
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
