// What a valid quest looks like when an admin creates or edits one.
// These rules mirror the database CHECK constraints (difficulty, track, xp >= 0), so bad
// input gets a clear 400 here instead of a cryptic constraint error (500) from Postgres.
const { z } = require('zod');
const { SLUG_PATTERN, SLUG_MAX_LENGTH } = require('./slug');

const TRACKS = ['frontend', 'backend'];
const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'];
const LANGUAGES = ['javascript']; // v1 is JavaScript only
const TITLE_MAX_LENGTH = 120;
const BRIEFING_MAX_LENGTH = 10_000;
const XP_MAX = 10_000;
const SORT_ORDER_MAX = 100_000;
// Gitea "owner/name". Neither part may start with a dot, so "../.." can't sneak in.
const TEMPLATE_REPO_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

const slugSchema = z
  .string()
  .max(SLUG_MAX_LENGTH)
  .regex(SLUG_PATTERN, 'use lowercase words joined by dashes');

// Fields an admin may set. `slug` is not here: it is chosen once at creation and never
// changed, because it lives in URLs (bookmarks) and later in enrollments and repo names.
const editableFields = {
  title: z.string().trim().min(1).max(TITLE_MAX_LENGTH),
  briefing: z.string().trim().min(1).max(BRIEFING_MAX_LENGTH),
  track: z.enum(TRACKS),
  language: z.enum(LANGUAGES),
  difficulty: z.enum(DIFFICULTIES),
  xp: z.number().int().min(0).max(XP_MAX),
  templateRepo: z.string().max(200).regex(TEMPLATE_REPO_PATTERN, 'must be "owner/name"'),
  sortOrder: z.number().int().min(0).max(SORT_ORDER_MAX),
  isPublished: z.boolean(),
};

// POST body. strictObject: unknown keys (e.g. "id", "role") are an error, not silently
// ignored, so a typo or a probing request is visible instead of quietly doing nothing.
// New quests start as drafts unless the admin says otherwise: safe by default.
const createQuestSchema = z.strictObject({
  slug: slugSchema,
  ...editableFields,
  language: editableFields.language.default('javascript'),
  sortOrder: editableFields.sortOrder.default(0),
  isPublished: editableFields.isPublished.default(false),
});

// PATCH body: any subset of the editable fields, but at least one. Sending "slug" is a 400.
const updateQuestSchema = z
  .strictObject(editableFields)
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'send at least one field to change');

// zod issues → one short human-readable string for the { error } envelope.
function describeIssues(error) {
  return error.issues
    .slice(0, 5)
    .map((issue) => (issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ');
}

module.exports = {
  TRACKS,
  DIFFICULTIES,
  LANGUAGES,
  BRIEFING_MAX_LENGTH,
  TEMPLATE_REPO_PATTERN,
  slugSchema,
  createQuestSchema,
  updateQuestSchema,
  describeIssues,
};
