import { describe, expect, it } from 'vitest';
import { barsLabel, quotePrompt } from '../../packages/ui/src/lib/prompt.js';
import { selectionBars } from '../../packages/ui/src/lib/selection.js';
import { barViews } from '@sibei/model';
import { aabaChart } from '@sibei/fixtures';

describe('quoting a selection for an agent (SIB2-301)', () => {
  const score = aabaChart();

  it('names a bar or a range the way the CLI and MCP spell it', () => {
    expect(barsLabel({ first: 5, last: 5 })).toBe('5');
    expect(barsLabel({ first: 5, last: 8 })).toBe('5-8');
  });

  it('quotes only the chosen bars, with their real addresses, the version and the CLI form', () => {
    const text = quotePrompt(score, 12, { first: 5, last: 6 });
    expect(text).toContain('Bars 5-6 of');
    expect(text).toContain('version 12');
    expect(text).toContain('bar5');
    expect(text).not.toContain('bar20');
    expect(text).toContain('sbscore show');
    expect(text).toContain('--bars 5-6');
    expect(text.endsWith('Change to make: ')).toBe(true);
  });

  it('finds the first and last bar of the picked items', () => {
    const items = (bar: number): string[] => barViews(score).find((view) => view.number === bar)!.items.map((item) => item.id);
    expect(selectionBars(score, [...items(3), ...items(6)])).toEqual({ first: 3, last: 6 });
    expect(selectionBars(score, items(4))).toEqual({ first: 4, last: 4 });
    expect(selectionBars(score, [])).toBeNull();
    expect(selectionBars(score, ['note-nope'])).toBeNull();
  });
});
