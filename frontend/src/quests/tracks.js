// Learning tracks, in the order the quest board shows them: frontend first, then backend.
export const TRACKS = [
  {
    key: 'frontend',
    title: 'Frontend track',
    intro: 'Build what users see: HTML, CSS and JavaScript in the browser.',
  },
  {
    key: 'backend',
    title: 'Backend track',
    intro: 'Build what runs on the server: Node.js, HTTP and APIs.',
  },
];

export function trackTitle(key) {
  return TRACKS.find((t) => t.key === key)?.title ?? 'Other missions';
}

// Splits the API's list into one group per track, keeping the API's order inside each group.
// Quests with a track this page doesn't know yet go into "Other missions" instead of vanishing.
// Tracks with no quests are left out.
export function groupByTrack(quests) {
  const known = new Set(TRACKS.map((t) => t.key));
  const groups = TRACKS.map((track) => ({ ...track, quests: quests.filter((q) => q.track === track.key) }));
  const other = quests.filter((q) => !known.has(q.track));
  if (other.length > 0) groups.push({ key: 'other', title: 'Other missions', intro: '', quests: other });
  return groups.filter((g) => g.quests.length > 0);
}
