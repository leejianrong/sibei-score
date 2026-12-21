import { describe, expect, it } from 'vitest';
import { OperationError, applyOperation, parseChartText } from '@sibei/api';
import { barViews, projectScore } from '@sibei/model';
import type { Score } from '@sibei/model';

const CHART = `
title: Blue Bossa
composer: Kenny Dorham
key: Cm
time: 4/4

[A Head]
|: Cm7 | Cm7 | Fm7 | Fm7 |
| Dm7b5 G7 | Cm7 | Cm7 G7@4 | Cm7 :|  // turnaround
[B]
| % | % | Dm7b5 | G7 |]
`;

function build(text: string): Score {
  let score: Score | null = null;
  for (const op of parseChartText(text, 'x')) score = applyOperation(score, op).score;
  return score!;
}

describe('parseChartText (SIB2-294)', () => {
  const score = build(CHART);
  const chords = (n: number): string[] => barViews(score).find((b) => b.number === n)!.chords.map((c) => c.text);

  it('reads the header and counts the bars', () => {
    expect(score.meta.title).toBe('Blue Bossa');
    expect(score.meta.key).toMatchObject({ tonic: 'C', mode: 'minor' });
    expect(score.bars.filter((b) => b.number > 0)).toHaveLength(12);
  });

  it('spreads chords over the bar, honours @beat, and repeats with %', () => {
    expect(chords(5)).toEqual(['Dm7b5', 'G7']);
    expect(barViews(score).find((b) => b.number === 5)!.chords.map((c) => c.onset)).toEqual([0, 960]);
    expect(chords(7)).toEqual(['Cm7', 'G7']);
    expect(chords(10)).toEqual(['Cm7']);
    expect(chords(10)).toEqual(['Cm7']);
  });

  it('sets repeats, the final barline and sections', () => {
    expect(score.bars[0]!.startBarline).toBe('repeat-start');
    expect(score.bars[7]!.endBarline).toBe('repeat-end');
    expect(score.bars[11]!.endBarline).toBe('final');
    expect(score.sections.map((s) => s.letter)).toEqual(['A', 'B']);
    expect(projectScore(score)).toContain('Blue Bossa');
  });

  it('says which line is wrong', () => {
    expect(() => parseChartText('| Cm7 Fm7 G7 |', 'x')).toThrow(/line 1.*beat/);
    expect(() => parseChartText('key: H\n| C |', 'x')).toThrow(OperationError);
    expect(() => parseChartText('hello', 'x')).toThrow(/line 1/);
    expect(() => parseChartText('', 'x')).toThrow(/no bars/);
  });
});

describe('fillChordOperations (SIB2-296)', () => {
  it('cycles a bar pattern over a range, spreading chords within a bar', async () => {
    const { fillChordOperations } = await import('@sibei/api');
    const ops = fillChordOperations(5, 8, 'Cm7 | Dm7b5 G7', 4);
    expect(ops.map((op) => { const chord = op as { target: string; payload: { text: string } }; return `${chord.target}=${chord.payload.text}`; })).toEqual([
      'bar5.beat1=Cm7',
      'bar6.beat1=Dm7b5',
      'bar6.beat3=G7',
      'bar7.beat1=Cm7',
      'bar8.beat1=Dm7b5',
      'bar8.beat3=G7',
    ]);
  });

  it('refuses an empty pattern and a backwards range', async () => {
    const { fillChordOperations } = await import('@sibei/api');
    expect(() => fillChordOperations(1, 4, ' | ', 4)).toThrow(/pattern is empty/);
    expect(() => fillChordOperations(4, 2, 'C', 4)).toThrow(/not a range/);
  });
});
