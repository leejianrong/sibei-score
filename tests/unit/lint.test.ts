import { describe, expect, it } from 'vitest';
import { applyOperation, parseChartText } from '@sibei/api';
import { lintScore } from '@sibei/model';
import type { Score } from '@sibei/model';

const build = (text: string): Score => {
  let score: Score | null = null;
  for (const op of parseChartText(text, 'x')) score = applyOperation(score, op).score;
  return score!;
};

describe('lintScore (SIB2-297)', () => {
  it('is quiet on a tidy chart', () => {
    expect(lintScore(build('|: Cm7 | Fm7 | Dm7b5 G7 | Cm7 :|'))).toEqual([]);
  });

  it('finds a hole in the chords, an unclosed repeat and a missing final barline', () => {
    const rules = lintScore(build('|: Cm7 | Fm7 | | Cm7 |')).map((f) => `${f.rule}@${f.address}`);
    expect(rules).toEqual(['empty-bar@bar3', 'unclosed-repeat@bar1', 'no-final-barline@bar4']);
  });

  it('does not nag an unwritten chart about empty bars', () => {
    expect(lintScore(build('| | | | |]')).map((f) => f.rule)).toEqual([]);
  });
});
