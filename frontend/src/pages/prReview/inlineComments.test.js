import { describe, expect, it } from 'vitest';
import { commentsByPath, splitByVisibility, visibleLines } from './inlineComments';

const PATCH = [
  'diff --git a/a.js b/a.js',
  '--- a/a.js',
  '+++ b/a.js',
  '@@ -1,3 +1,3 @@',
  ' keep',
  '-old',
  '+new',
  ' tail',
  '@@ -20,2 +20,3 @@',
  ' x',
  '+added',
  ' y',
  '\\ No newline at end of file',
].join('\n');

describe('visibleLines', () => {
  it('collects new-file and old-file line numbers from every hunk', () => {
    const v = visibleLines(PATCH);
    expect([...v.new].sort((a, b) => a - b)).toEqual([1, 2, 3, 20, 21, 22]);
    expect([...v.old].sort((a, b) => a - b)).toEqual([1, 2, 3, 20, 21]);
  });

  it('ignores the header and returns nothing for an empty patch', () => {
    expect(visibleLines('').new.size).toBe(0);
    expect(visibleLines(null).old.size).toBe(0);
    expect(visibleLines('diff --git a/x b/x\n--- a/x\n+++ b/x').new.size).toBe(0);
  });
});

describe('commentsByPath', () => {
  it('groups inline comments by file, carrying the review author, verdict and staleness', () => {
    const map = commentsByPath([
      {
        reviewerLogin: 'priya',
        state: 'REQUEST_CHANGES',
        stale: true,
        comments: [
          { id: 1, path: 'a.js', line: 2, body: 'why?' },
          { id: 2, path: 'b.js', line: 1, body: 'ok', authorLogin: 'priya2' },
        ],
      },
      { reviewerLogin: 'arjun', state: 'COMMENT', comments: [{ id: 3, path: 'a.js', oldLine: 2, body: 'gone' }] },
      { reviewerLogin: 'x', state: 'APPROVED', comments: [] },
    ]);
    expect([...map.keys()]).toEqual(['a.js', 'b.js']);
    expect(map.get('a.js')).toEqual([
      {
        id: 1,
        line: 2,
        oldLine: null,
        body: 'why?',
        authorLogin: 'priya',
        reviewState: 'REQUEST_CHANGES',
        outdated: true,
      },
      { id: 3, line: null, oldLine: 2, body: 'gone', authorLogin: 'arjun', reviewState: 'COMMENT', outdated: false },
    ]);
    expect(map.get('b.js')[0].authorLogin).toBe('priya2');
  });

  it('copes with no reviews or comments without a path', () => {
    expect(commentsByPath(null).size).toBe(0);
    expect(commentsByPath([{ comments: [{ id: 1, body: 'x' }] }]).size).toBe(0);
  });
});

describe('splitByVisibility', () => {
  it('puts comments on shown lines in the diff and the rest aside', () => {
    const c = (id, line, oldLine = null) => ({ id, line, oldLine });
    const { inDiff, elsewhere } = splitByVisibility(
      [c(1, 2), c(2, 50), c(3, null, 2), c(4, null, 99), c(5, null)],
      PATCH,
    );
    expect(inDiff.map((x) => x.id)).toEqual([1, 3]);
    expect(elsewhere.map((x) => x.id)).toEqual([2, 4, 5]);
  });
});
