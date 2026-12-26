// Helpers to show review comments inside the Files tab, on the line they were written on.

export const REVIEW_STATE_LABEL = {
  APPROVED: 'Approved',
  REQUEST_CHANGES: 'Changes requested',
  COMMENT: 'Comment',
};

// Which line numbers a patch actually shows: new-file numbers (context + added lines) and
// old-file numbers (context + removed lines). Read from the hunk headers "@@ -a,b +c,d @@".
export function visibleLines(patch) {
  const lines = { new: new Set(), old: new Set() };
  if (!patch) return lines;
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || line.startsWith('\\')) continue; // "\ No newline at end of file"
    if (line.startsWith('+')) lines.new.add(newNo++);
    else if (line.startsWith('-')) lines.old.add(oldNo++);
    else if (line.startsWith(' ') || line === '') {
      lines.new.add(newNo++);
      lines.old.add(oldNo++);
    }
  }
  return lines;
}

// Reviews (from GET /reviews) → Map of file path → that file's inline comments, oldest review first.
export function commentsByPath(reviews) {
  const byPath = new Map();
  for (const review of reviews ?? []) {
    for (const c of review.comments ?? []) {
      if (!c.path) continue;
      const list = byPath.get(c.path) ?? [];
      list.push({
        id: c.id,
        line: c.line ?? null,
        oldLine: c.oldLine ?? null,
        body: c.body ?? '',
        authorLogin: c.authorLogin ?? review.reviewerLogin ?? 'unknown',
        reviewState: review.state,
        outdated: Boolean(review.stale),
      });
      byPath.set(c.path, list);
    }
  }
  return byPath;
}

// Comments that can sit on a row of this diff, and the rest (their line isn't in the diff any
// more, usually because new commits moved the code). The rest are listed above the diff.
export function splitByVisibility(comments, patch) {
  const visible = visibleLines(patch);
  const inDiff = [];
  const elsewhere = [];
  for (const c of comments) {
    const shown = c.line ? visible.new.has(c.line) : c.oldLine ? visible.old.has(c.oldLine) : false;
    (shown ? inDiff : elsewhere).push(c);
  }
  return { inDiff, elsewhere };
}
