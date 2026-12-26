import { describe, expect, it } from 'vitest';
import { SLUG_MAX_LENGTH, slugify } from './slugify';

// Same rule the API enforces (api/src/quests/slug.js).
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe('slugify', () => {
  it('turns a mission title into a URL-safe slug', () => {
    expect(slugify('Signal Boost')).toBe('signal-boost');
    expect(slugify('Échos & Signals: Part 2!')).toBe('echos-signals-part-2');
    expect(slugify('  Relay   Station  ')).toBe('relay-station');
  });

  it('always produces something the API slug rule accepts (or an empty string)', () => {
    for (const title of ['--Hi--', 'a_b_c', '../../etc/passwd', "x' OR '1'='1", '🚀 Launch Day', 'A'.repeat(300)]) {
      const slug = slugify(title);
      expect(slug.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
      expect(SLUG_PATTERN.test(slug)).toBe(true);
    }
  });

  it('returns an empty string when nothing usable is left', () => {
    expect(slugify('')).toBe('');
    expect(slugify('!!!')).toBe('');
    expect(slugify(undefined)).toBe('');
  });

  it('never ends with a dash after cutting a long title', () => {
    const slug = slugify(`${'a'.repeat(SLUG_MAX_LENGTH - 1)} b`);
    expect(slug.endsWith('-')).toBe(false);
  });
});
