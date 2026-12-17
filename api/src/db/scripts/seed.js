// Loads the starter quests into the database: `npm run seed`.
// Idempotent: quests are matched by slug, so running it again updates instead of duplicating.
// All quests are written in one transaction: either every quest is saved, or none is.
const { pool, withTransaction } = require('../pool');
const { makeQuestStore } = require('../questStore');
const { starterQuests } = require('../seeds/starterQuests');

async function seed() {
  await withTransaction(async (db) => {
    const quests = makeQuestStore(db);
    for (const quest of starterQuests) {
      const row = await quests.upsertQuest(quest);
      console.log(`Saved quest "${row.slug}" (id ${row.id})`);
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
