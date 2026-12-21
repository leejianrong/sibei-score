import { describe, expect, it } from 'vitest';
import { makeBar, makeChord, makeNote, makeScore, parsePitch } from '@sibei/model';
import { chordMidi, parseChord, playbackOrder, playbackPlan } from '@sibei/music';

const quarter = { value: 4, dots: 0 } as const;
const note = (id: string, onset: number, spec: string, extra = {}) =>
  makeNote({ id, onset, duration: quarter, pitch: parsePitch(spec), ...extra });

describe('playbackPlan', () => {
  it('times four quarter notes at 120 bpm', () => {
    const score = makeScore({
      id: 's',
      bars: [makeBar({ id: 'b1', number: 1, items: [0, 1, 2, 3].map((i) => note(`n${i}`, i * 480, 'C4')) })],
    });
    const plan = playbackPlan(score, { chords: false });
    expect(plan.notes.map((n) => n.start)).toEqual([0, 0.5, 1, 1.5]);
    expect(plan.notes[0]!.duration).toBeCloseTo(0.5);
    expect(plan.duration).toBeCloseTo(2);
  });

  it('plays a tied pair as one long note', () => {
    const score = makeScore({
      id: 's',
      bars: [
        makeBar({ id: 'b1', number: 1, items: [note('a', 1440, 'G4', { tie: 'start' })] }),
        makeBar({ id: 'b2', number: 2, items: [note('b', 0, 'G4', { tie: 'stop' })] }),
      ],
    });
    const plan = playbackPlan(score, { chords: false });
    expect(plan.notes).toHaveLength(1);
    expect(plan.notes[0]!.duration).toBeCloseTo(1);
  });

  it('unfolds a repeat with a first and second ending', () => {
    const bar = (n: number, extra = {}) => makeBar({ id: `b${n}`, number: n, ...extra });
    const score = makeScore({
      id: 's',
      bars: [
        bar(1, { startBarline: 'repeat-start' }),
        bar(2, { ending: { numbers: [1], role: 'start-stop' }, endBarline: 'repeat-end' }),
        bar(3, { ending: { numbers: [2], role: 'start-stop' } }),
        bar(4),
      ],
    });
    expect(playbackOrder(score)).toEqual([0, 1, 0, 2, 3]);
  });

  it('comps a chord as a block and reads the tempo mark', () => {
    const score = makeScore({
      id: 's',
      bars: [makeBar({ id: 'b1', number: 1, chords: [makeChord({ id: 'c', onset: 0, text: 'Dm7' })] })],
    });
    score.meta.tempo = { unit: { value: 4, dots: 0 }, bpm: 60 };
    const plan = playbackPlan(score);
    expect(plan.notes.map((n) => n.midi)).toEqual([50, 53, 57, 60]);
    expect(plan.duration).toBeCloseTo(4);
  });
});

describe('chordMidi', () => {
  const tones = (text: string) => {
    const parsed = parseChord(text);
    if (parsed?.kind !== 'chord') throw new Error(text);
    return chordMidi(parsed.structure);
  };
  it('spells the common qualities', () => {
    expect(tones('C')).toEqual([48, 52, 55]);
    expect(tones('G7')).toEqual([55, 59, 62, 65]);
    expect(tones('Bbmaj7')).toEqual([58, 62, 65, 69]);
    expect(tones('Cm7b5')).toEqual([48, 51, 54, 58]);
  });
});
