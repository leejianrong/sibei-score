import { describe, expect, it } from 'vitest';
import { applyOperation } from '@sibei/api';
import { projectScore } from '@sibei/model';

describe('projectScore bars (SIB2-295)', () => {
  const score = applyOperation(null, { type: 'score.create', payload: { id: 's', barCount: 12 } }).score;

  it('prints only the asked bars, with their real numbers, and says so', () => {
    const text = projectScore(score, { bars: { first: 5, last: 8 } });
    expect(text).toContain('showing bars 5-8 of 12');
    expect(text).toMatch(/\b5\b/);
    expect(text).not.toMatch(/^\s*1\s/m);
    expect(projectScore(score, { bars: { first: 5, last: 8 } }).length).toBeLessThan(projectScore(score).length);
  });

  it('a range past the end shows no bars', () => {
    expect(projectScore(score, { bars: { first: 40, last: 41 } })).toContain('(no bars)');
  });
});
