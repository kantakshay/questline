import { describe, expect, it } from 'vitest';
import { groupByTrack, trackTitle, TRACKS } from './tracks';

const q = (slug, track) => ({ slug, track });

describe('groupByTrack', () => {
  it('puts frontend before backend, whatever order the quests arrive in', () => {
    const groups = groupByTrack([q('b1', 'backend'), q('f1', 'frontend')]);
    expect(groups.map((g) => g.key)).toEqual(['frontend', 'backend']);
  });

  it('keeps the API order inside each track', () => {
    const groups = groupByTrack([q('f2', 'frontend'), q('b1', 'backend'), q('f1', 'frontend')]);
    expect(groups[0].quests.map((x) => x.slug)).toEqual(['f2', 'f1']);
  });

  it('leaves out tracks that have no quests', () => {
    const groups = groupByTrack([q('b1', 'backend')]);
    expect(groups.map((g) => g.key)).toEqual(['backend']);
    expect(groupByTrack([])).toEqual([]);
  });

  it('never drops a quest with an unknown or missing track: it goes to "Other missions" last', () => {
    const groups = groupByTrack([q('m1', 'mobile'), q('f1', 'frontend'), q('x1', undefined)]);
    expect(groups.map((g) => g.key)).toEqual(['frontend', 'other']);
    expect(groups[1].title).toBe('Other missions');
    expect(groups[1].quests.map((x) => x.slug)).toEqual(['m1', 'x1']);
    const total = groups.reduce((n, g) => n + g.quests.length, 0);
    expect(total).toBe(3);
  });
});

describe('trackTitle', () => {
  it('names known tracks and falls back safely for unknown ones', () => {
    expect(trackTitle('frontend')).toBe('Frontend track');
    expect(trackTitle('backend')).toBe('Backend track');
    expect(trackTitle('mobile')).toBe('Other missions');
    expect(TRACKS.map((t) => t.key)).toEqual(['frontend', 'backend']);
  });
});
