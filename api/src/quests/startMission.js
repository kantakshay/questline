// M3: "Start mission" = create the student's own Gitea repo from the quest template, give
// them push access, and record the enrollment.
//
// Two systems, no shared transaction: Gitea (repos) and Postgres (enrollments). So the order
// of steps and the failure handling are designed by hand:
//   1. Already enrolled? Return that enrollment (idempotent: a double-click or retry is safe).
//   2. Create the (private) repo in Gitea. If it already exists (an earlier attempt crashed after this
//      step), reuse it instead of failing: that's what makes retries recover.
//   3. Add the student as a collaborator + protect `main`. If this fails, delete the repo we
//      just created (compensation), so no half-finished repo is left behind.
//   4. Insert the enrollment. UNIQUE (user_id, quest_id) settles a race between two
//      simultaneous clicks: the loser just reads the winner's row.

const { GiteaApiError } = require('../gitea/giteaApi');

class MissionError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'MissionError';
    this.status = status;
  }
}

// "agent-dossier" + "Ravi.K" → "agent-dossier-ravi.k". Gitea repo names allow letters,
// digits, "-", "_" and "."; anything else becomes "-".
function missionRepoName(slug, giteaLogin) {
  return `${slug}-${giteaLogin}`
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .slice(0, 100);
}

async function createOrReuseRepo(giteaApi, { templateOwner, templateName, owner, name, description }) {
  try {
    const repo = await giteaApi.generateFromTemplate({
      templateOwner,
      templateName,
      owner,
      name,
      description,
    });
    return { repo, createdNow: true };
  } catch (err) {
    if (err instanceof GiteaApiError && err.status === 409) {
      const repo = await giteaApi.getRepo(owner, name);
      if (repo) return { repo, createdNow: false };
    }
    throw err;
  }
}

async function startMission({ user, slug, questStore, missionStore, giteaApi, config, logger = console }) {
  const quest = await questStore.getPublishedQuestForEnrollment(slug);
  if (!quest) throw new MissionError(404, 'quest not found');

  const existing = await missionStore.findEnrollment(user.id, quest.id);
  if (existing) return { enrollment: existing, created: false };

  if (!user.gitea_login)
    throw new MissionError(409, 'your account has no Gitea login to give repo access to');
  if (!giteaApi?.isConfigured)
    throw new MissionError(503, 'mission launch is not configured on the server yet');

  const [templateOwner, templateName] = quest.template_repo.split('/');
  const owner = config.giteaMissionsOrg;
  const name = missionRepoName(quest.slug, user.gitea_login);

  let repo;
  let createdNow;
  try {
    ({ repo, createdNow } = await createOrReuseRepo(giteaApi, {
      templateOwner,
      templateName,
      owner,
      name,
      description: `${quest.title}: mission repo of ${user.gitea_login}`,
    }));
  } catch (err) {
    logger.error(`Creating mission repo ${owner}/${name} failed:`, err.message);
    if (err.status === 404)
      throw new MissionError(503, "this mission's template repo isn't ready yet; tell mission control");
    throw new MissionError(502, "mission control couldn't create your repo. Try again in a minute");
  }

  try {
    // A reused repo may come from before repos were private: lock it down first.
    if (!createdNow && !repo.private) await giteaApi.editRepo(owner, name, { private: true });
    await giteaApi.addCollaborator(owner, name, user.gitea_login, 'write');
    if (config.giteaAdminLogin) {
      await giteaApi.protectMainBranch(owner, name, config.giteaAdminLogin).catch((err) => {
        // A reused repo already has the rule: "already exists" counts as done.
        if (!(err instanceof GiteaApiError && (err.status === 409 || err.status === 422))) throw err;
      });
    }
  } catch (err) {
    logger.error(`Setting up access on ${owner}/${name} failed:`, err.message);
    if (createdNow) {
      // Compensation: undo step 2 so the next attempt starts clean.
      await giteaApi.deleteRepo(owner, name).catch((cleanupErr) => {
        logger.error(`Cleanup of ${owner}/${name} also failed:`, cleanupErr.message);
      });
    }
    throw new MissionError(
      502,
      "mission control couldn't give you access to your repo. Try again in a minute",
    );
  }

  const inserted = await missionStore.insertEnrollment({
    userId: user.id,
    questId: quest.id,
    repoFullName: repo.full_name,
    cloneUrl: repo.clone_url,
  });
  const enrollment = await missionStore.findEnrollment(user.id, quest.id);
  return { enrollment, created: inserted };
}

module.exports = { startMission, missionRepoName, MissionError };
