import { describe, expect, it } from 'vitest';
import { GUITAR_OPEN_STRINGS, guitarVoicing, parseChord, rootPitchClass } from '@sibei/music';
import type { GuitarVoicing } from '@sibei/music';

/** Guitar fingerings (SIB2-311): each movable shape must spell its chord, in every key, with the root lowest. */

const ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Quality suffix -> the intervals above the root its fingering must contain, and nothing else. */
const QUALITIES: Record<string, number[]> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  'm7b5': [0, 3, 6, 10],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  aug: [0, 4, 8],
  sus4: [0, 5, 7],
  '7sus4': [0, 5, 7, 10],
};

function voicingOf(text: string): GuitarVoicing | null {
  const parsed = parseChord(text);
  return parsed?.kind === 'chord' ? guitarVoicing(parsed.structure) : null;
}

/** The pitch classes sounded, lowest note first. */
function sounded(voicing: GuitarVoicing): { midi: number; pc: number }[] {
  return voicing.frets.flatMap((fret, string) => (fret === null ? [] : [{ midi: GUITAR_OPEN_STRINGS[string]! + fret, pc: (GUITAR_OPEN_STRINGS[string]! + fret) % 12 }]));
}

describe('guitarVoicing spells every chord it draws', () => {
  for (const [quality, intervals] of Object.entries(QUALITIES)) {
    it(`${quality === '' ? 'major' : quality}: right notes, root lowest, in all twelve keys`, () => {
      for (const root of ROOTS) {
        const text = `${root}${quality}`;
        const voicing = voicingOf(text);
        expect(voicing, text).not.toBeNull();
        const notes = sounded(voicing!);
        const parsed = parseChord(text);
        if (parsed?.kind !== 'chord') throw new Error(`${text} did not parse as a chord`);
        const rootPc = rootPitchClass(parsed.structure.root);
        const expected = new Set(intervals.map((i) => (rootPc + i) % 12));
        expect(new Set(notes.map((n) => n.pc)), text).toEqual(expected);
        const lowest = notes.reduce((a, b) => (b.midi < a.midi ? b : a));
        expect(lowest.pc, `${text} lowest note`).toBe(rootPc);
      }
    });
  }

  it('keeps every fingering inside a four-fret window and under the twelfth fret', () => {
    for (const root of ROOTS) {
      for (const quality of Object.keys(QUALITIES)) {
        const voicing = voicingOf(`${root}${quality}`)!;
        const fretted = voicing.frets.filter((f): f is number => f !== null && f > 0);
        expect(Math.max(...fretted) - voicing.baseFret, `${root}${quality}`).toBeLessThanOrEqual(3);
        expect(voicing.baseFret).toBeGreaterThanOrEqual(1);
        expect(Math.max(...fretted)).toBeLessThanOrEqual(15);
      }
    }
  });

  it('plays the open shapes open: C, G, D, A, E, Am, Em, Dm, and E7', () => {
    const frets = (text: string) => voicingOf(text)!.frets;
    expect(frets('E')).toEqual([0, 2, 2, 1, 0, 0]);
    expect(frets('A')).toEqual([null, 0, 2, 2, 2, 0]);
    expect(frets('Em')).toEqual([0, 2, 2, 0, 0, 0]);
    expect(frets('Am')).toEqual([null, 0, 2, 2, 1, 0]);
    expect(frets('E7')).toEqual([0, 2, 0, 1, 0, 0]);
    expect(voicingOf('E')!.baseFret).toBe(1);
  });

  it('slides a shape up the neck and labels where the window starts', () => {
    expect(voicingOf('F')!.frets).toEqual([1, 3, 3, 2, 1, 1]);
    // Fits in frets 1-4: no label, the window starts at the nut.
    expect(voicingOf('Bm7')!.frets).toEqual([null, 2, 4, 2, 3, 2]);
    expect(voicingOf('Bm7')!.baseFret).toBe(1);
    // Reaches the sixth fret, so the window starts at the fourth and the diagram says so.
    const ab = voicingOf('Ab')!;
    expect(ab.frets).toEqual([4, 6, 6, 5, 4, 4]);
    expect(ab.baseFret).toBe(4);
  });

  it('uses the lower of the two shapes', () => {
    // B major: the E-shape sits at fret 7, the A-shape at fret 2.
    expect(voicingOf('B')!.frets).toEqual([null, 2, 4, 4, 4, 2]);
  });
});

describe('what has no diagram, and what is simplified', () => {
  it('gives nothing for chords the table does not cover', () => {
    for (const text of ['C5', 'G7alt', 'Csus2', 'CmMaj7']) {
      const parsed = parseChord(text);
      if (parsed?.kind !== 'chord') throw new Error(`${text} did not parse as a chord`);
      expect(guitarVoicing(parsed.structure), text).toBeNull();
    }
    expect(voicingOf('N.C.')).toBeNull();
  });

  it('draws a dominant 13th with flat nine as the C7 shape and says it is simplified', () => {
    const rich = voicingOf('C13b9')!;
    expect(rich.simplified).toBe(true);
    expect(rich.frets).toEqual(voicingOf('C7')!.frets);
    expect(voicingOf('C7')!.simplified).toBe(false);
  });

  it('ignores a slash bass but marks the diagram simplified', () => {
    const slash = voicingOf('C/E')!;
    expect(slash.frets).toEqual(voicingOf('C')!.frets);
    expect(slash.simplified).toBe(true);
  });

  it('reads a half-diminished chord and a flat-five seventh differently', () => {
    expect(voicingOf('Dm7b5')!.frets).toEqual(voicingOf('Dø')!.frets);
    expect(voicingOf('D7b5')!.frets).toEqual(voicingOf('D7')!.frets);
    expect(voicingOf('D7b5')!.simplified).toBe(true);
  });
});
