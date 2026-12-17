// A slug is a quest's public, URL-safe name: lowercase letters and digits in groups
// joined by single dashes ("first-contact"). Used in URLs, the CLI and Gitea repo names,
// so the rule lives in one place.
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX_LENGTH = 100;

function isValidSlug(value) {
  return typeof value === 'string' && value.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(value);
}

module.exports = { SLUG_PATTERN, SLUG_MAX_LENGTH, isValidSlug };
