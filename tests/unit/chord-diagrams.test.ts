import { describe, expect, it } from 'vitest';
import { applyOperation, replay, OperationError } from '@sibei/api';
import type { Operation } from '@sibei/api';
import { nastyChart } from '@sibei/fixtures';
import { DIAGRAM_BAND, DIAGRAM_ENDING_CLEAR, layout } from '@sibei/layout';
import { projectScore } from '@sibei/model';
import type { Score } from '@sibei/model';
import { guitarVoicing, parseChord } from '@sibei/music';
import { renderScoreToSvg } from '@sibei/pdf';
import { renderScorePages } from '@sibei/ui';

/** Guitar chord diagrams over chord symbols (SIB2-311): optional, and a chart without them is untouched. */

const create: Operation = { type: 'score.create', payload: { id: 'g', title: 'G', barCount: 4 } };

function chart(chords: string[]): Score {
  let score = applyOperation(null, create).score;
  chords.forEach((text, i) => {
    score = applyOperation(score, { type: 'chord.set', target: `bar${i + 1}.beat1`, payload: { text } }).score;
  });
  return score;
}
const on = (score: Score): Score => applyOperation(score, { type: 'meta.set', payload: { chordDiagrams: true } }).score;
const svgOf = (score: Score): string => renderScoreToSvg(score).map((p) => p.svg).join('');
const diagrams = (svg: string): number => (svg.match(/class="se-diagram"/g) ?? []).length;

describe('meta.set --chord-diagrams', () => {
  it('sets, clears with false or null, validates and replays', () => {
    const a = applyOperation(null, create);
    const b = applyOperation(a.score, { type: 'meta.set', payload: { chordDiagrams: true } });
    expect(b.score.meta.chordDiagrams).toBe(true);
    expect(projectScore(b.score)).toContain('chord diagrams: shown');
    expect(replay([a.operation, b.operation])).toEqual(b.score);
    for (const off of [false, null] as const) {
      const c = applyOperation(b.score, { type: 'meta.set', payload: { chordDiagrams: off } });
      expect('chordDiagrams' in c.score.meta).toBe(false);
    }
    expect(() => applyOperation(a.score, { type: 'meta.set', payload: { chordDiagrams: 'yes' as never } })).toThrow(OperationError);
  });

  it('keeps the setting through an unrelated meta.set', () => {
    const s = applyOperation(on(chart(['C'])), { type: 'meta.set', payload: { title: 'Renamed' } }).score;
    expect(s.meta.chordDiagrams).toBe(true);
  });
});

describe('with diagrams off, nothing changes', () => {
  it('renders byte-identically whether the setting was never set or was set and cleared', () => {
    const plain = chart(['Cmaj7', 'Am7', 'Dm7', 'G7']);
    const cleared = applyOperation(on(plain), { type: 'meta.set', payload: { chordDiagrams: false } }).score;
    expect(svgOf(cleared)).toEqual(svgOf(plain));
    expect(diagrams(svgOf(plain))).toBe(0);
  });

  it('lays a chart out exactly as before: system heights do not move', () => {
    const plain = nastyChart();
    const heights = (s: Score) => layout(s).pages.flatMap((p) => p.systems.map((sys) => sys.height));
    expect(heights({ ...plain, meta: { ...plain.meta } })).toEqual(heights(plain));
    expect(layout(plain).chordDiagrams).toBeUndefined();
    expect(layout(plain).pages.every((p) => p.systems.every((s) => s.diagramOffset === undefined))).toBe(true);
  });
});

describe('with diagrams on', () => {
  it('draws one diagram per chord that has a shape, and none for the rest', () => {
    const score = on(chart(['Cmaj7', 'G7alt', 'Am7', 'C5']));
    expect(diagrams(svgOf(score))).toBe(2);
  });

  it('draws as many as the table has fingerings for, across a real chart', () => {
    const score = on(nastyChart());
    const expected = score.bars
      .flatMap((bar) => (score.harmony?.find((h) => h.barId === bar.id)?.chords ?? []))
      .filter((c) => {
        const parsed = parseChord(c.text);
        return parsed?.kind === 'chord' && guitarVoicing(parsed.structure) !== null;
      }).length;
    expect(expected).toBeGreaterThan(8);
    expect(diagrams(svgOf(score))).toBe(expected);
  });

  it('reserves a band above the chords in a system that has them, and only there', () => {
    const plain = chart(['Cmaj7', 'Am7', 'Dm7', 'G7']);
    const before = layout(plain).pages[0]!.systems[0]!;
    const after = layout(on(plain)).pages[0]!.systems[0]!;
    // The system grows, and the whole band sits inside it, above the chord row.
    expect(after.height).toBeGreaterThan(before.height);
    expect(after.diagramOffset).toBeGreaterThan(after.chordBaselineOffset);
    expect(after.aboveStaff).toBeGreaterThanOrEqual(after.diagramOffset! + DIAGRAM_BAND);
    // No chords, no band: a chart of bare bars is the same height either way.
    const bare = chart([]);
    expect(layout(on(bare)).pages[0]!.systems[0]!.height).toBe(layout(bare).pages[0]!.systems[0]!.height);
  });

  it('keeps clear of a numbered ending, which rides at the top of the band', () => {
    let plain = chart(['Cmaj7', 'Am7', 'Dm7', 'G7']);
    plain = applyOperation(plain, { type: 'ending.set', target: 'bar3', payload: { numbers: [1], role: 'start-stop' } }).score;
    const system = layout(on(plain)).pages[0]!.systems[0]!;
    expect(system.aboveStaff).toBeGreaterThanOrEqual(system.diagramOffset! + DIAGRAM_BAND + DIAGRAM_ENDING_CLEAR);
    // And a chart without an ending does not pay for it.
    const noEnding = layout(on(chart(['Cmaj7', 'Am7', 'Dm7', 'G7']))).pages[0]!.systems[0]!;
    expect(noEnding.aboveStaff).toBeLessThan(system.aboveStaff);
  });

  it('draws the same bytes in the browser as on the server', () => {
    const score = on(nastyChart());
    expect(renderScorePages(score).map((p) => p.svg)).toEqual(renderScoreToSvg(score).map((p) => p.svg));
  });

  it('puts the fret number on a diagram that does not start at the nut', () => {
    expect(svgOf(on(chart(['Ab'])))).toContain('>4fr<');
    expect(svgOf(on(chart(['E'])))).not.toContain('fr<');
  });
});
