// `npm run gitea:bootstrap`: makes a Gitea instance ready for Questline missions.
//   1. the template org and the missions org exist
//   2. every quest in the database has a template repo (README = briefing + starter files),
//      marked as a Gitea template so student repos can be generated from it
//   3. the missions org has ONE org-level webhook pointing at the API, so every student repo
//      (current and future) reports its PRs without per-repo setup
// Idempotent: anything that already exists is left alone. Safe to re-run after adding quests.
const config = require('../../config');
const { pool } = require('../pool');
const { makeQuestStore } = require('../questStore');
const { createGiteaApi } = require('../../gitea/giteaApi');

const WEBHOOK_EVENTS = [
  'pull_request',
  'pull_request_sync',
  'pull_request_review_approved',
  'pull_request_review_rejected',
  'pull_request_review_comment',
];

function starterFiles(quest) {
  const readme = `# ${quest.title}\n\n${quest.briefing}\n\n---\n\n## How to submit\n\n\`\`\`bash\ngit switch -c mission\n# ...write your code...\ngit add .\ngit commit -m "Complete ${quest.slug}"\ngit push -u origin mission\n\`\`\`\n\nThen open a pull request from \`mission\` into \`main\`. \`main\` is protected: only mission control merges.\n`;
  if (quest.track === 'frontend') {
    return {
      'README.md': readme,
      'index.html': `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>${quest.title}</title>\n    <link rel="stylesheet" href="style.css" />\n  </head>\n  <body>\n    <!-- Mission starts here, agent. -->\n    <script src="script.js"></script>\n  </body>\n</html>\n`,
      'style.css': '/* Your styles go here. */\n',
      'script.js': '// Your JavaScript goes here.\n',
    };
  }
  return {
    'README.md': readme,
    'package.json': `${JSON.stringify({ name: quest.slug, version: '1.0.0', private: true, main: 'index.js', scripts: { start: 'node index.js' } }, null, 2)}\n`,
    'index.js': "// Mission starts here, agent.\nconsole.log('Agent online.');\n",
  };
}

async function ensureOrg(gitea, name, description) {
  if (await gitea.getOrg(name)) return console.log(`org ${name}: exists`);
  await gitea.createOrg(name, description);
  console.log(`org ${name}: created`);
}

async function ensureTemplateRepo(gitea, quest) {
  const [owner, name] = quest.template_repo.split('/');
  await ensureOrg(gitea, owner, 'Questline mission templates');
  const repo = await gitea.getRepo(owner, name);
  if (repo) {
    if (!repo.template) await gitea.editRepo(owner, name, { template: true });
  } else {
    await gitea.createOrgRepo(owner, {
      name,
      description: `Mission template: ${quest.title}`,
      template: true,
    });
  }
  // Fill in starter files that are missing (also repairs a template whose creation was cut short).
  // The README that auto_init writes is replaced once by the mission README; after that, edits
  // made in Gitea are kept.
  let written = 0;
  for (const [file, content] of Object.entries(starterFiles(quest))) {
    const current = await gitea.getFile(owner, name, file);
    const isAutoReadme =
      file === 'README.md' &&
      current &&
      !Buffer.from(current.content ?? '', 'base64')
        .toString()
        .includes('How to submit');
    if (current && !isAutoReadme) continue;
    await gitea.putFile(owner, name, file, { content, message: `Add ${file}`, sha: current?.sha });
    written += 1;
  }
  console.log(
    `template ${quest.template_repo}: ${repo ? 'exists' : 'created'}, ${written} starter file(s) written`,
  );
}

async function ensureWebhook(gitea) {
  if (!config.giteaWebhookSecret)
    throw new Error('GITEA_WEBHOOK_SECRET must be set before creating the webhook');
  const hooks = await gitea.listOrgHooks(config.giteaMissionsOrg);
  if (hooks.some((h) => h.config?.url === config.webhookTargetUrl)) {
    return console.log(`webhook on ${config.giteaMissionsOrg}: exists`);
  }
  await gitea.createOrgHook(config.giteaMissionsOrg, {
    url: config.webhookTargetUrl,
    secret: config.giteaWebhookSecret,
    events: WEBHOOK_EVENTS,
  });
  console.log(`webhook on ${config.giteaMissionsOrg} → ${config.webhookTargetUrl}: created`);
}

async function main() {
  // Generous timeout: creating a repo with an initial commit can take a while on a small box.
  const gitea = createGiteaApi({
    baseUrl: config.giteaBaseUrl,
    token: config.giteaApiToken,
    timeoutMs: 120_000,
  });
  if (!gitea.isConfigured) throw new Error('Set GITEA_ADMIN_TOKEN in api/.env first');

  await ensureOrg(gitea, config.giteaTemplateOrg, 'Questline mission templates');
  await ensureOrg(gitea, config.giteaMissionsOrg, 'Questline student mission repos');

  const quests = makeQuestStore(pool);
  for (const summary of await quests.listAllQuests()) {
    const quest = await quests.getQuestBySlug(summary.slug);
    await ensureTemplateRepo(gitea, quest);
  }
  await ensureWebhook(gitea);
}

main()
  .then(() => console.log('Gitea bootstrap complete.'))
  .catch((err) => {
    console.error('Gitea bootstrap failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
