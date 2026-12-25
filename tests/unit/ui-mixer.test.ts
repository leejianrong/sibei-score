import { describe, expect, it } from 'vitest';
import { applyOperation } from '@sibei/api';
import type { Operation } from '@sibei/api';
import type { Score } from '@sibei/model';
import { CHORD_CHANNEL, playbackPlan } from '@sibei/music';
import { SOUNDS, defaultChannel, effectiveGain, loadMix, mixFor, saveMix } from '../../packages/ui/src/lib/mixer.js';

/** The playback mixer (SIB2-312): which channels a chart has, and what mute, solo and volume do to them. */

function band(bassPlays = true): Score {
  const ops: Operation[] = [
    { type: 'score.create', payload: { id: 'b', title: 'Band', barCount: 2 } },
    { type: 'part.add', payload: { name: 'Bass', instrument: 32, staffType: 'standard' } },
    { type: 'note.add', target: 's1.bar1.beat1', payload: { pitch: 'C5', duration: { value: 4, dots: 0 } } },
    ...(bassPlays ? [{ type: 'note.add', target: 's2.bar1.beat1', payload: { pitch: 'C3', duration: { value: 4, dots: 0 } } } as Operation] : []),
    { type: 'chord.set', target: 'bar1.beat1', payload: { text: 'Cmaj7' } },
  ];
  let score: Score | null = null;
  for (const op of ops) score = applyOperation(score, op).score;
  return score!;
}

describe('the plan names its channels', () => {
  const plan = playbackPlan(band());

  it('lists each part that sounds in score order, then the chords, and tags each note with its channel', () => {
    const ids = plan.channels.map((c) => c.id);
    expect(plan.channels.map((c) => c.label).slice(1)).toEqual(['Bass', 'Chords']);
    expect(plan.notes.find((n) => n.midi === 48)!.channel).toBe(ids[1]);
    expect(plan.notes.find((n) => n.midi === 72)!.channel).toBe(ids[0]);
    expect(ids.at(-1)).toBe(CHORD_CHANNEL);
    expect(plan.channels.at(-1)).toMatchObject({ label: 'Chords', kind: 'chords' });
    expect(plan.channels[0]).toMatchObject({ kind: 'part' });
    for (const note of plan.notes) expect(ids).toContain(note.channel);
    expect(plan.notes.filter((n) => n.voice === 'chord').every((n) => n.channel === CHORD_CHANNEL)).toBe(true);
    expect(plan.notes.filter((n) => n.voice === 'melody').every((n) => n.channel !== CHORD_CHANNEL)).toBe(true);
  });

  it('calls a part that has no name Part N, so a row is never blank', () => {
    expect(playbackPlan(band()).channels[0]!.label).toBe('Part 1');
  });

  it('leaves out a part with nothing to play, and the chords when they are switched off', () => {
    expect(playbackPlan(band(false)).channels.map((c) => c.label)).not.toContain('Bass');
    expect(playbackPlan(band(), { chords: false }).channels.map((c) => c.id)).not.toContain(CHORD_CHANNEL);
  });
});

describe('effectiveGain', () => {
  const channels = [
    { id: 'part-1', label: 'Lead', kind: 'part' as const },
    { id: 'part-2', label: 'Bass', kind: 'part' as const },
    { id: CHORD_CHANNEL, label: 'Chords', kind: 'chords' as const },
  ];
  const base = () => mixFor(channels);

  it('plays every channel at its own volume by default', () => {
    const mix = base();
    expect(effectiveGain(mix, 'part-1')).toBe(defaultChannel(channels[0]!).volume);
    expect(effectiveGain(mix, CHORD_CHANNEL)).toBeLessThan(effectiveGain(mix, 'part-1'));
  });

  it('mutes one channel without touching the others', () => {
    const mix = { ...base(), 'part-2': { ...base()['part-2']!, mute: true } };
    expect(effectiveGain(mix, 'part-2')).toBe(0);
    expect(effectiveGain(mix, 'part-1')).toBeGreaterThan(0);
  });

  it('solo silences everything not soloed, and several solos play together', () => {
    const solo = (...ids: string[]) => Object.fromEntries(Object.entries(base()).map(([id, c]) => [id, { ...c, solo: ids.includes(id) }]));
    const one = solo('part-2');
    expect([effectiveGain(one, 'part-1'), effectiveGain(one, CHORD_CHANNEL)]).toEqual([0, 0]);
    expect(effectiveGain(one, 'part-2')).toBeGreaterThan(0);
    const two = solo('part-1', 'part-2');
    expect(effectiveGain(two, 'part-1')).toBeGreaterThan(0);
    expect(effectiveGain(two, 'part-2')).toBeGreaterThan(0);
    expect(effectiveGain(two, CHORD_CHANNEL)).toBe(0);
  });

  it('keeps a muted channel silent even when it is also soloed', () => {
    const mix = { ...base(), 'part-1': { ...base()['part-1']!, solo: true, mute: true } };
    expect(effectiveGain(mix, 'part-1')).toBe(0);
  });

  it('a volume of 0 is silent and an unknown channel is silent', () => {
    expect(effectiveGain({ ...base(), 'part-1': { ...base()['part-1']!, volume: 0 } }, 'part-1')).toBe(0);
    expect(effectiveGain(base(), 'nope')).toBe(0);
  });
});

describe('mixFor and storage', () => {
  const channels = [{ id: 'part-1', label: 'Lead', kind: 'part' as const }];

  it('keeps a choice, adds defaults for a new channel and drops a gone one', () => {
    const chosen = { 'part-1': { mute: true, solo: false, volume: 0.3, sound: 'square' as const }, 'part-9': defaultChannel(channels[0]!) };
    const mix = mixFor([...channels, { id: CHORD_CHANNEL, label: 'Chords', kind: 'chords' as const }], chosen);
    expect(mix['part-1']).toEqual(chosen['part-1']);
    expect(mix[CHORD_CHANNEL]).toEqual(defaultChannel({ id: CHORD_CHANNEL, label: 'Chords', kind: 'chords' }));
    expect('part-9' in mix).toBe(false);
  });

  it('repairs a hand-edited value instead of trusting it', () => {
    const mix = mixFor(channels, { 'part-1': { mute: 'yes', solo: 1, volume: 9, sound: 'organ' } as never });
    expect(mix['part-1']).toEqual({ mute: false, solo: false, volume: 1, sound: 'triangle' });
    expect(mixFor(channels, { 'part-1': { volume: Number.NaN } as never })['part-1']!.volume).toBe(0.9);
  });

  it('round-trips through storage per chart, and reads nothing from a broken store', () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const mix = mixFor(channels, { 'part-1': { mute: true, solo: false, volume: 0.5, sound: 'sine' } });
    saveMix('a', mix, store);
    expect(loadMix('a', store)).toEqual(mix);
    expect(loadMix('b', store)).toEqual({});
    data.set('sibei.mixer.c', '{not json');
    expect(loadMix('c', store)).toEqual({});
    data.set('sibei.mixer.d', '[1,2]');
    expect(loadMix('d', store)).toEqual({});
    expect(loadMix('a', { getItem: () => { throw new Error('blocked'); } })).toEqual({});
  });

  it('offers the sounds a person can pick', () => {
    expect(SOUNDS.map((s) => s.id)).toEqual(['triangle', 'sine', 'square', 'sawtooth']);
  });
});
