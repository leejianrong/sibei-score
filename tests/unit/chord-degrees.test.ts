import { describe, expect, it } from 'vitest';
import { applyOperation, OperationError } from '@sibei/api';
import { CHORD_STYLE_PRESET_STYLES, chordGlyphText, degreeLabel } from '@sibei/engrave';
import { renderScoreToSvg } from '@sibei/pdf';
import type { Score } from '@sibei/model';

/** Nashville numbers and Roman numerals (SIB2-310): each root as its degree in the key. */

const C = { step: 'C', alter: 0 } as const;
const style = (kind: 'nashville' | 'roman', tonic: { step: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'; alter: -1 | 0 | 1 }) => ({
  ...CHORD_STYLE_PRESET_STYLES[kind],
  tonic,
});

describe('degreeLabel', () => {
  it('names the degree by letter and the accidental by semitone, in C', () => {
    const at = (step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B', alter: -1 | 0 | 1) => degreeLabel({ step, alter }, C, 'nashville');
    expect([at('C', 0), at('D', 0), at('E', 0), at('F', 0), at('G', 0), at('A', 0), at('B', 0)]).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect([at('E', -1), at('B', -1), at('G', 1), at('F', 1), at('A', -1)]).toEqual(['♭3', '♭7', '♯5', '♯4', '♭6']);
  });

  it('follows the key, spelled by letter, so enharmonic roots keep their own degree', () => {
    // In Bb: Eb is the 4, F the 5, Ab the flat 7 (borrowed), A natural the 7.
    const bb = { step: 'B', alter: -1 } as const;
    expect(degreeLabel({ step: 'E', alter: -1 }, bb, 'nashville')).toBe('4');
    expect(degreeLabel({ step: 'A', alter: -1 }, bb, 'nashville')).toBe('♭7');
    expect(degreeLabel({ step: 'A', alter: 0 }, bb, 'nashville')).toBe('7');
    // G# and Ab are different degrees of C (5 sharp vs 6 flat), as the spelling says.
    expect(degreeLabel({ step: 'G', alter: 1 }, C, 'roman')).toBe('♯V');
    expect(degreeLabel({ step: 'A', alter: -1 }, C, 'roman')).toBe('♭VI');
  });

  it('writes Roman numerals in lower case when asked', () => {
    expect(degreeLabel({ step: 'D', alter: 0 }, C, 'roman', true)).toBe('ii');
    expect(degreeLabel({ step: 'D', alter: 0 }, C, 'roman')).toBe('II');
  });
});

describe('chords drawn as degrees', () => {
  it('draws a ii-V-I in Nashville numbers and keeps the quality glyphs', () => {
    const s = style('nashville', C);
    expect(['Dm7', 'G7', 'Cmaj7'].map((c) => chordGlyphText(c, s))).toEqual(['2m7', '57', '1Δ7']);
    expect(chordGlyphText('Ebmaj7', s)).toBe('♭3Δ7');
    expect(chordGlyphText('C/E', s)).toBe('1/3');
  });

  it('draws a ii-V-I in Roman numerals, lower case for minor with no m', () => {
    const s = style('roman', C);
    expect(['Dm7', 'G7', 'Cmaj7'].map((c) => chordGlyphText(c, s))).toEqual(['ii7', 'V7', 'IΔ7']);
    expect(chordGlyphText('Bm7b5', s)).toBe('viiø7');
    expect(chordGlyphText('F#dim7', s)).toBe('♯iv°7');
  });

  it('reads the same chords against another key', () => {
    expect(['Cm7', 'F7', 'Bbmaj7'].map((c) => chordGlyphText(c, style('roman', { step: 'B', alter: -1 })))).toEqual(['ii7', 'V7', 'IΔ7']);
    expect(['Am7', 'C', 'G'].map((c) => chordGlyphText(c, style('nashville', { step: 'A', alter: 0 })))).toEqual(['1m7', '♭3', '♭7']);
  });

  it('falls back to letters when no key is supplied, and leaves unparsed text alone', () => {
    expect(chordGlyphText('Dm7', CHORD_STYLE_PRESET_STYLES.roman)).toBe('Dm7');
    expect(chordGlyphText('Play 4', style('roman', C))).toBe('Play 4');
  });
});

describe('the chart setting', () => {
  const create = { type: 'score.create', payload: { id: 'c', title: 'T', barCount: 2 } } as const;

  it('accepts nashville and roman, rejects the rest, and the render changes with the key', () => {
    const base = applyOperation(null, create).score;
    for (const preset of ['nashville', 'roman'] as const) {
      expect(applyOperation(base, { type: 'meta.set', payload: { chordStyle: preset } }).score.meta.chordStyle).toBe(preset);
    }
    expect(() => applyOperation(base, { type: 'meta.set', payload: { chordStyle: 'solfege' as never } })).toThrow(OperationError);

    const withChord = (key: Score['meta']['key']): Score => {
      let score = applyOperation(base, { type: 'meta.set', payload: { chordStyle: 'roman' } }).score;
      score = applyOperation(score, { type: 'chord.set', target: 'bar1.beat1', payload: { text: 'Dm7' } }).score;
      return { ...score, meta: { ...score.meta, key } };
    };
    const inC = renderScoreToSvg(withChord({ tonic: 'C', alter: 0, mode: 'major' })).map((p) => p.svg).join('');
    const inD = renderScoreToSvg(withChord({ tonic: 'D', alter: 0, mode: 'major' })).map((p) => p.svg).join('');
    expect(inC).toContain('>ii<');
    expect(inD).toContain('>i<');
    expect(inC).not.toEqual(inD);
  });
});
