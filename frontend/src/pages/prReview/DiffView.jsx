import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { html } from 'diff2html';
import 'diff2html/bundles/css/diff2html.min.css';
import CommentThread from './CommentThread';

// One file's patch rendered by diff2html, with review comment threads (and Reply boxes) under
// their lines. This module is loaded lazily (React.lazy in PrFiles), so diff2html and its CSS
// are only downloaded when someone opens the Files tab.
//
// dangerouslySetInnerHTML is safe here ONLY because diff2html HTML-escapes everything it puts
// in the page: code lines and file names alike. Diffs are written by students, so treat them as
// hostile input. PrReview.test.jsx keeps a <script>/<img onerror> diff as a regression test.
// A shared empty list: a fresh `[]` default on every render would re-run the layout effect
// below forever (new array → effect → setThreads → render → new array…).
const NO_COMMENTS = [];

function DiffView({ patch, comments = NO_COMMENTS, prAuthor, onReply }) {
  const ref = useRef(null);
  const rows = useRef(new Map()); // thread key → { tr, td } we inserted into diff2html's table
  const [threads, setThreads] = useState([]);
  const markup = useMemo(
    () => html(patch, { drawFileList: false, outputFormat: 'line-by-line', matching: 'lines', colorScheme: 'dark' }),
    [patch],
  );

  // diff2html's HTML isn't managed by React, so we add an empty <tr> under each commented line
  // and render the thread into it with a portal (normal React: state, events, text escaping).
  // A thread keeps its <tr> while its line stays in the diff, so an open Reply box keeps its
  // text when the reviews reload. If the diff itself changes, React replaces the HTML, our rows
  // are gone with it, and they are created again.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const groups = groupByRow(root, comments);
    const next = new Map();
    for (const g of groups) {
      let slot = rows.current.get(g.key);
      if (!slot || !root.contains(slot.tr)) slot = newRow();
      if (g.anchor.nextElementSibling !== slot.tr) g.anchor.after(slot.tr);
      next.set(g.key, slot);
    }
    for (const [key, slot] of rows.current) if (!next.has(key)) slot.tr.remove();
    rows.current = next;
    setThreads(groups.map((g) => ({ ...g, cell: next.get(g.key).td })));
  }, [markup, comments]);

  // Leaving the page (or closing the file): take our rows out too.
  useLayoutEffect(() => {
    const current = rows;
    return () => current.current.forEach((slot) => slot.tr.remove());
  }, []);

  return (
    <>
      <div ref={ref} className="pr-diff" dangerouslySetInnerHTML={{ __html: markup }} />
      {threads.map((t) =>
        createPortal(
          <CommentThread
            comments={t.comments}
            line={t.line}
            oldLine={t.oldLine}
            prAuthor={prAuthor}
            onReply={onReply}
          />,
          t.cell,
          t.key,
        ),
      )}
    </>
  );
}

function newRow() {
  const tr = document.createElement('tr');
  tr.className = 'pr-inline-row';
  const td = document.createElement('td');
  td.colSpan = 2;
  tr.append(td);
  return { tr, td };
}

// The row showing new-file line `line` (or, for a comment on a removed line, old-file `oldLine`).
function findRow(root, { line, oldLine }) {
  const [selector, wanted] = line ? ['.line-num2', line] : ['.line-num1', oldLine];
  for (const row of root.querySelectorAll('tbody tr:not(.pr-inline-row)')) {
    if (row.querySelector(selector)?.textContent.trim() === String(wanted)) return row;
  }
  return null;
}

// Comments on the same spot form one thread (that's also how Gitea groups replies).
function groupByRow(root, comments) {
  const groups = new Map();
  for (const c of comments) {
    const key = c.line ? `new:${c.line}` : `old:${c.oldLine}`;
    if (!groups.has(key)) {
      const anchor = findRow(root, c);
      if (!anchor) continue;
      groups.set(key, { key, anchor, line: c.line, oldLine: c.line ? null : c.oldLine, comments: [] });
    }
    groups.get(key).comments.push(c);
  }
  return [...groups.values()];
}

export default DiffView;
