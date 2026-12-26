// "Échos & Signals: Part 2!" → "echos-signals-part-2"
// Only a suggestion for the admin form; the API validates the real slug rule.
export const SLUG_MAX_LENGTH = 100;

export function slugify(text) {
  return String(text ?? '')
    .normalize('NFKD') // split "é" into "e" + an accent mark…
    .replace(/[\u0300-\u036f]/g, '') // …then drop the accent marks
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-') // anything else becomes a dash; runs collapse to one
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, ''); // no dash at either end
}
