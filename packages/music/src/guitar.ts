import type { ChordStructure, Root } from './chord.js';

/**
 * A guitar fingering for a chord symbol (SIB2-311), from a small table of movable shapes rather than a dictionary of
 * voicings: the open-position and barre shapes every player learns first, an E-shape (root on the sixth string) and an
 * A-shape (root on the fifth), slid to the root. Plain TypeScript, no drawing: the engraver turns it into a diagram.
 *
 * It is a *suggestion*, never stored. Extensions and alterations are dropped (a C13b9 shows the C7 shape, and says it
 * is simplified), and a chord with no shape here (a power chord, `alt`, a sus2, a minor-major seventh) has none.
 */

export interface GuitarVoicing {
  /** Absolute fret per string, sixth (low E) to first (high e); `null` is a muted string, `0` an open one. */
  frets: readonly (number | null)[];
  /** The fret at the top of the diagram: 1 when the shape fits in the first four frets, else its lowest fretted fret. */
  baseFret: number;
  /** The shape for the plain chord was used: tensions, alterations or a slash bass were left out. */
  simplified: boolean;
}

type Shape = readonly (number | null)[];
type Quality = 'maj' | 'min' | '6' | 'm6' | '7' | 'maj7' | 'm7' | 'm7b5' | 'dim' | 'dim7' | 'aug' | 'sus4' | '7sus4';

/** Frets relative to the root's fret; the root is the sixth string. */
const E_SHAPES: Partial<Record<Quality, Shape>> = {
  maj: [0, 2, 2, 1, 0, 0],
  min: [0, 2, 2, 0, 0, 0],
  '6': [0, 2, 2, 1, 2, 0],
  m6: [0, 2, 2, 0, 2, 0],
  '7': [0, 2, 0, 1, 0, 0],
  maj7: [0, 2, 1, 1, 0, 0],
  m7: [0, 2, 0, 0, 0, 0],
  m7b5: [0, 1, 0, 0, null, null],
  aug: [0, 3, 2, 1, 1, 0],
  sus4: [0, 2, 2, 2, 0, 0],
  '7sus4': [0, 2, 0, 2, 0, 0],
};

/** The root is the fifth string. */
const A_SHAPES: Record<Quality, Shape> = {
  maj: [null, 0, 2, 2, 2, 0],
  min: [null, 0, 2, 2, 1, 0],
  '6': [null, 0, 2, 2, 2, 2],
  m6: [null, 0, 2, 2, 1, 2],
  '7': [null, 0, 2, 0, 2, 0],
  maj7: [null, 0, 2, 1, 2, 0],
  m7: [null, 0, 2, 0, 1, 0],
  m7b5: [null, 0, 1, 0, 1, null],
  dim: [null, 0, 1, 2, 1, null],
  dim7: [null, 0, 1, 2, 1, 2],
  aug: [null, 0, 3, 2, 2, 1],
  sus4: [null, 0, 2, 2, 3, 0],
  '7sus4': [null, 0, 2, 0, 3, 0],
};

/** Open-string pitches, sixth to first, as MIDI numbers (E2 A2 D3 G3 B3 E4). */
export const GUITAR_OPEN_STRINGS: readonly number[] = [40, 45, 50, 55, 59, 64];

const STEP_PC: Record<Root['step'], number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** The pitch class (0-11) of a chord root. */
export function rootPitchClass(root: Root): number {
  return (((STEP_PC[root.step] + root.alter) % 12) + 12) % 12;
}

/** The plain quality a structure reduces to, and whether anything was dropped getting there; null when no shape fits. */
function qualityOf(s: ChordStructure): { quality: Quality; simplified: boolean } | null {
  if (s.power || s.alt) return null;
  const flatFive = s.alterations.some((a) => a.degree === 5 && a.alter === -1);
  const sharpFive = s.alterations.some((a) => a.degree === 5 && a.alter === 1);
  const otherTensions = s.alterations.some((a) => a.degree !== 5) || s.extension !== null || s.additions.length > 0;
  const simplified = otherTensions || s.bass !== null;

  if (s.suspension === 'sus2') return null;
  if (s.suspension === 'sus4') {
    if (s.seventh === 'minor') return { quality: '7sus4', simplified };
    return s.seventh === null ? { quality: 'sus4', simplified } : null;
  }
  switch (s.triad) {
    case 'major': {
      if (sharpFive && s.seventh === null) return { quality: 'aug', simplified };
      if (s.seventh === 'minor') return { quality: '7', simplified: simplified || flatFive || sharpFive };
      if (s.seventh === 'major') return { quality: 'maj7', simplified: simplified || flatFive || sharpFive };
      if (s.seventh !== null) return null;
      return { quality: s.sixth ? '6' : 'maj', simplified: simplified || flatFive || sharpFive };
    }
    case 'minor': {
      if (s.seventh === 'minor') return flatFive ? { quality: 'm7b5', simplified } : { quality: 'm7', simplified: simplified || sharpFive };
      if (s.seventh !== null) return null;
      return { quality: s.sixth ? 'm6' : 'min', simplified: simplified || flatFive || sharpFive };
    }
    case 'diminished':
      return s.seventh === 'diminished' ? { quality: 'dim7', simplified } : s.seventh === null ? { quality: 'dim', simplified } : null;
    case 'augmented':
      return s.seventh === null ? { quality: 'aug', simplified } : null;
  }
}

/**
 * The fingering for a chord, or null when the table has none. Of the two shapes that reach the root it takes the one
 * that sits lower on the neck; with no fret to spare for an open chord that is the open shape itself.
 */
export function guitarVoicing(structure: ChordStructure): GuitarVoicing | null {
  const found = qualityOf(structure);
  if (found === null) return null;
  const pc = rootPitchClass(structure.root);
  const eShape = E_SHAPES[found.quality];
  const eFret = (pc - 4 + 12) % 12;
  const aFret = (pc - 9 + 12) % 12;
  const useE = eShape !== undefined && eFret <= aFret;
  const shape = useE ? eShape : A_SHAPES[found.quality];
  const offset = useE ? eFret : aFret;
  const frets = shape.map((fret) => (fret === null ? null : fret + offset));

  // A barre (offset above 0) fingers its open-shape strings at the offset fret, so those are fretted too.
  const fretted = frets.filter((fret): fret is number => fret !== null && fret > 0);
  const highest = fretted.length === 0 ? 0 : Math.max(...fretted);
  const lowest = fretted.length === 0 ? 1 : Math.min(...fretted);
  return { frets, baseFret: highest <= 4 ? 1 : lowest, simplified: found.simplified };
}
