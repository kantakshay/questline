// Request shapes for pull request routes (admin queue and PR review).
const { z } = require('zod');

// PRs are addressed by repo + number (their natural key in Gitea), never by our internal id:
// /api/prs/questline-missions/agent-dossier-ravi/1. Neither repo part may start with a dot,
// so "../.." can't sneak into the Gitea API path.
const repoPart = z
  .string()
  .max(100)
  .regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/);
const prParams = z.object({
  owner: repoPart,
  repo: repoPart,
  number: z.coerce.number().int().positive().max(1_000_000),
});

// ?page=&limit= for lists. Defaults keep a single response small; max caps what one call costs.
const pageQuery = (defaultLimit, maxLimit) =>
  z.object({
    page: z.coerce.number().int().positive().max(10_000).default(1),
    limit: z.coerce.number().int().positive().max(maxLimit).default(defaultLimit),
  });

// The API speaks GitHub-style names (APPROVE); Gitea wants APPROVED.
const REVIEW_EVENTS = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'REQUEST_CHANGES', COMMENT: 'COMMENT' };
const REVIEW_BODY_MAX = 10_000;
const COMMENT_BODY_MAX = 5_000;
const MAX_INLINE_COMMENTS = 50;

// POST /api/prs/:owner/:repo/:number/reviews. The whole JSON body is also capped at 50kb by
// the /api body parser, so the per-field limits below are the realistic ones.
const reviewBody = z
  .strictObject({
    event: z.enum(Object.keys(REVIEW_EVENTS)),
    body: z.string().trim().max(REVIEW_BODY_MAX).default(''),
    comments: z
      .array(
        z
          .strictObject({
            path: z.string().trim().min(1).max(500),
            // A line of the NEW file (added or unchanged code), or oldLine: a line of the OLD file
            // (removed code). Exactly one. Replying in a thread = a comment on the same spot.
            line: z.number().int().positive().max(1_000_000).optional(),
            oldLine: z.number().int().positive().max(1_000_000).optional(),
            body: z.string().trim().min(1).max(COMMENT_BODY_MAX),
          })
          .refine((c) => (c.line === undefined) !== (c.oldLine === undefined), {
            message: 'give either line (new file) or oldLine (removed code), not both',
          }),
      )
      .max(MAX_INLINE_COMMENTS)
      .default([]),
  })
  // Asking for changes without saying which is useless to the student.
  .refine((b) => b.event !== 'REQUEST_CHANGES' || b.body, {
    message: 'say what needs to change',
    path: ['body'],
  })
  // An empty comment is noise: a COMMENT needs a body or at least one inline comment.
  .refine((b) => b.event !== 'COMMENT' || b.body || b.comments.length > 0, {
    message: 'write a comment or add inline comments',
    path: ['body'],
  });

module.exports = { prParams, pageQuery, reviewBody, REVIEW_EVENTS, MAX_INLINE_COMMENTS };
