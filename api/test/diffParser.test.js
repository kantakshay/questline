const test = require('node:test');
const assert = require('node:assert/strict');
const { splitDiff } = require('../src/gitea/diffParser');

const DIFF = [
  'diff --git a/src/index.js b/src/index.js',
  'index 1111111..2222222 100644',
  '--- a/src/index.js',
  '+++ b/src/index.js',
  '@@ -1,3 +1,4 @@',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  '+const c = 4;',
  '--- not a header, a removed line that starts with dashes',
  'diff --git a/NEW.md b/NEW.md',
  'new file mode 100644',
  'index 0000000..3333333',
  '--- /dev/null',
  '+++ b/NEW.md',
  '@@ -0,0 +1 @@',
  '+# Hello',
  'diff --git a/old.txt b/old.txt',
  'deleted file mode 100644',
  'index 4444444..0000000',
  '--- a/old.txt',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-bye',
  'diff --git a/a name.js b/b name.js',
  'similarity index 100%',
  'rename from a name.js',
  'rename to b name.js',
  'diff --git a/logo.png b/logo.png',
  'index 5555555..6666666 100644',
  'Binary files a/logo.png and b/logo.png differ',
  '',
].join('\n');

test('splitDiff: one entry per file with path, status and +/- counts', () => {
  const files = splitDiff(DIFF);
  assert.deepEqual(
    files.map((f) => [f.path, f.status, f.additions, f.deletions, f.binary]),
    [
      ['src/index.js', 'modified', 2, 2, false],
      ['NEW.md', 'added', 1, 0, false],
      ['old.txt', 'deleted', 0, 1, false],
      ['b name.js', 'renamed', 0, 0, false],
      ['logo.png', 'modified', 0, 0, true],
    ],
  );
  assert.equal(files[3].oldPath, 'a name.js');
  assert.equal(files[0].oldPath, null);
});

test('splitDiff: each patch is exactly that file, starting at its diff --git header', () => {
  const files = splitDiff(DIFF);
  assert.ok(files[0].patch.startsWith('diff --git a/src/index.js'));
  assert.ok(!files[0].patch.includes('NEW.md'));
  assert.ok(files[1].patch.endsWith('+# Hello'));
});

test('splitDiff: windows line endings are normalised', () => {
  const files = splitDiff(DIFF.replace(/\n/g, '\r\n'));
  assert.equal(files.length, 5);
  assert.equal(files[0].additions, 2);
  assert.ok(!files[0].patch.includes('\r'));
});

test('splitDiff: empty or non-diff input gives no files (never throws)', () => {
  assert.deepEqual(splitDiff(''), []);
  assert.deepEqual(splitDiff(null), []);
  assert.deepEqual(splitDiff('<html>proxy error</html>'), []);
});
