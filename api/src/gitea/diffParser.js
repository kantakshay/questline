// Split a unified diff (what `git diff` / Gitea's `.diff` endpoint returns) into one entry per file.
//
// Why parse it ourselves: Gitea's /pulls/{n}/files lists the changed files but has no patch
// text, and the frontend's diff viewer needs the patch per file. One `.diff` download gives
// us every patch; splitting it on the `diff --git` headers gives them per file.

const stripPrefix = (p) => {
  if (!p || p === '/dev/null') return null;
  let path = p.trim();
  // git quotes paths with unusual characters: "a/some file.js"
  if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1);
  return path.replace(/^[ab]\//, '');
};

// "a/src/x.js b/src/x.js" → "src/x.js". Only reliable when both sides are the same path,
// which is the case whenever there are no ---/+++ or rename lines to read instead.
function pathFromHeader(rest) {
  const mid = (rest.length - 1) / 2;
  if (Number.isInteger(mid) && rest[mid] === ' ') {
    const left = stripPrefix(rest.slice(0, mid));
    const right = stripPrefix(rest.slice(mid + 1));
    if (left === right) return left;
  }
  return stripPrefix(rest.split(' ')[0]);
}

function parseFile(chunk) {
  const lines = chunk.split('\n');
  const header = lines[0].slice('diff --git '.length);
  let oldPath;
  let newPath;
  let status = 'modified';
  let binary = false;
  let additions = 0;
  let deletions = 0;
  let inHunk = false;

  for (const line of lines.slice(1)) {
    if (inHunk) {
      if (line.startsWith('+')) additions += 1;
      else if (line.startsWith('-')) deletions += 1;
      else if (line.startsWith('@@')) continue;
      continue;
    }
    if (line.startsWith('@@')) inHunk = true;
    else if (line.startsWith('new file mode')) status = 'added';
    else if (line.startsWith('deleted file mode')) status = 'deleted';
    else if (line.startsWith('rename from ')) {
      status = 'renamed';
      oldPath = line.slice('rename from '.length);
    } else if (line.startsWith('rename to ')) newPath = line.slice('rename to '.length);
    else if (line.startsWith('--- ')) oldPath = stripPrefix(line.slice(4)) ?? oldPath;
    else if (line.startsWith('+++ ')) newPath = stripPrefix(line.slice(4)) ?? newPath;
    else if (line.startsWith('Binary files ') || line === 'GIT binary patch') binary = true;
  }

  const fallback = pathFromHeader(header);
  const path = newPath ?? (status === 'deleted' ? (oldPath ?? fallback) : fallback);
  return {
    path,
    oldPath: status === 'renamed' ? (oldPath ?? null) : null,
    status,
    binary,
    additions,
    deletions,
    patch: chunk,
  };
}

function splitDiff(text) {
  if (!text) return [];
  const normalised = text.replace(/\r\n/g, '\n');
  // Each file starts at a line beginning with "diff --git ". Anything before the first one
  // (there shouldn't be anything) is ignored.
  const starts = [];
  const re = /^diff --git /gm;
  let m;
  while ((m = re.exec(normalised)) !== null) starts.push(m.index);
  return starts.map((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : normalised.length;
    return parseFile(normalised.slice(start, end).replace(/\n$/, ''));
  });
}

module.exports = { splitDiff };
