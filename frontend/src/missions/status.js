// How a mission's status reads in the UI. Mission language, not ticket-tracker language.
export const MISSION_STATUS = {
  in_progress: { label: 'In progress', tone: 'accent' },
  in_review: { label: 'In review', tone: 'warning' },
  changes_requested: { label: 'Changes requested', tone: 'warning' },
  merged: { label: 'Complete', tone: 'success' },
};

export const REVIEW_STATUS_LABEL = {
  awaiting_review: 'Awaiting review',
  in_review: 'Being reviewed',
  changes_requested: 'Changes requested',
  approved: 'Approved',
};

export const missionStatus = (status) => MISSION_STATUS[status] ?? { label: status, tone: 'accent' };

// "Active" = the ball is in the student's court: still coding, or fixing review feedback.
export const isActive = (mission) => mission.status === 'in_progress' || mission.status === 'changes_requested';

// The in-app review page of a PR: /prs/questline-missions/agent-dossier-ravi/1
export const reviewPagePath = (repoFullName, number) =>
  `/prs/${repoFullName.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(number)}`;

export function cloneCommand(cloneUrl) {
  return `git clone ${cloneUrl}`;
}
