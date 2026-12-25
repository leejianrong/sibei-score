import { describe, expect, it } from 'vitest';
import { applyOperation, replay, OperationError } from '@sibei/api';
import type { Operation } from '@sibei/api';
import { DEFAULT_MUSIC_FONT, units } from '@sibei/engrave';
import { barViews, projectScore } from '@sibei/model';
import type { Score } from '@sibei/model';
import { renderScoreToSvg } from '@sibei/pdf';
import { loadFont, pageChordBoxes, renderScorePages } from '@sibei/ui';

/** Moving a chord or text direction by hand (SIB2-313): the op, its survival, and that it prints and can be clicked. */

const create: Operation = { type: 'score.create', payload: { id: 'c', title: 'T', barCount: 4 } };
const chordAt = (score: Score, bar: number) => barViews(score).find((b) => b.number === bar)!.chords[0]!;
const textAt = (score: Score, bar: number) => barViews(score).find((b) => b.number === bar)!.annotations[0]!;

function chart(): Score {
  let s = applyOperation(null, create).score;
  s = applyOperation(s, { type: 'chord.set', target: 'bar1.beat1', payload: { text: 'Dm7' } }).score;
  s = applyOperation(s, { type: 'text.set', target: 'bar2.beat1', payload: { text: 'solo' } }).score;
  return s;
}

describe('nudge.set', () => {
  it('stores an absolute offset on a chord, by beat or by id, and replays', () => {
    const a = applyOperation(null, create);
    const b = applyOperation(a.score, { type: 'chord.set', target: 'bar1.beat1', payload: { text: 'Dm7' } });
    const c = applyOperation(b.score, { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 1.5, dy: -1 } });
    expect(chordAt(c.score, 1).nudge).toEqual({ dx: 1.5, dy: -1 });
    const byId = applyOperation(c.score, { type: 'nudge.set', target: chordAt(c.score, 1).id, payload: { dx: 2, dy: 0.25 } });
    expect(chordAt(byId.score, 1).nudge).toEqual({ dx: 2, dy: 0.25 });
    expect(replay([a.operation, b.operation, c.operation, byId.operation])).toEqual(byId.score);
  });

  it('moves a text direction when asked, and an annotation id names its own', () => {
    const s = chart();
    const byBeat = applyOperation(s, { type: 'nudge.set', target: 'bar2.beat1', payload: { object: 'text', dx: 1, dy: 1 } });
    expect(textAt(byBeat.score, 2).nudge).toEqual({ dx: 1, dy: 1 });
    expect(chordAt(byBeat.score, 1).nudge).toBeUndefined();
    const byId = applyOperation(s, { type: 'nudge.set', target: textAt(s, 2).id, payload: { dx: -2, dy: 0 } });
    expect(textAt(byId.score, 2).nudge).toEqual({ dx: -2, dy: 0 });
  });

  it('puts an object back with 0, 0, leaving no field behind', () => {
    const moved = applyOperation(chart(), { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 3, dy: 3 } });
    const back = applyOperation(moved.score, { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 0, dy: -0 } });
    expect('nudge' in chordAt(back.score, 1)).toBe(false);
    expect(back.score).toEqual(chart());
  });

  it('keeps a nudge through re-typing the chord or the text', () => {
    let s = applyOperation(chart(), { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 1, dy: 1 } }).score;
    s = applyOperation(s, { type: 'nudge.set', target: 'bar2.beat1', payload: { object: 'text', dx: 2, dy: 2 } }).score;
    s = applyOperation(s, { type: 'chord.set', target: 'bar1.beat1', payload: { text: 'G7' } }).score;
    s = applyOperation(s, { type: 'text.set', target: 'bar2.beat1', payload: { text: 'comp' } }).score;
    expect(chordAt(s, 1)).toMatchObject({ text: 'G7', nudge: { dx: 1, dy: 1 } });
    expect(textAt(s, 2)).toMatchObject({ text: 'comp', nudge: { dx: 2, dy: 2 } });
  });

  it('rounds to a hundredth and refuses nonsense, with a message that says what to do', () => {
    const s = chart();
    const rounded = applyOperation(s, { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 1.23456, dy: 0 } });
    expect(chordAt(rounded.score, 1).nudge).toEqual({ dx: 1.23, dy: 0 });
    for (const payload of [{ dx: Number.NaN, dy: 0 }, { dx: 0, dy: 31 }, { dx: '1' as never, dy: 0 }, { dx: 0, dy: 0, object: 'note' as never }]) {
      expect(() => applyOperation(s, { type: 'nudge.set', target: 'bar1.beat1', payload })).toThrow(OperationError);
    }
    expect(() => applyOperation(s, { type: 'nudge.set', target: 'bar3.beat1', payload: { dx: 1, dy: 0 } })).toThrow(/no chord symbol at bar3.beat1/);
    expect(() => applyOperation(s, { type: 'nudge.set', target: 'bar1.beat1', payload: { object: 'text', dx: 1, dy: 0 } })).toThrow(/no text direction/);
  });

  it('shows in the projection under its bar', () => {
    const s = applyOperation(chart(), { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 1.5, dy: -1 } }).score;
    expect(projectScore(s)).toMatch(/bar1\s+nudge chord-\d+ \+1\.5,-1/);
    expect(projectScore(chart())).not.toContain('nudge');
  });
});

describe('a nudged chord on the page', () => {
  const moved = applyOperation(chart(), { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 2, dy: -1.5 } }).score;

  it('prints moved: the server render differs, and the browser draws the same bytes', () => {
    const plain = renderScoreToSvg(chart()).map((p) => p.svg);
    const server = renderScoreToSvg(moved).map((p) => p.svg);
    expect(server).not.toEqual(plain);
    expect(renderScorePages(moved).map((p) => p.svg)).toEqual(server);
  });

  it('an un-nudged chart renders exactly as before', () => {
    const back = applyOperation(moved, { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 0, dy: 0 } }).score;
    expect(renderScoreToSvg(back).map((p) => p.svg)).toEqual(renderScoreToSvg(chart()).map((p) => p.svg));
  });

  it('moves the symbol by exactly the offset, in staff spaces', () => {
    const before = svg(chart());
    const after = svg(moved);
    expect(after.x - before.x).toBeCloseTo(units(2), 1);
    expect(after.y - before.y).toBeCloseTo(units(-1.5), 1);
    function svg(score: Score): { x: number; y: number } {
      const tag = renderScoreToSvg(score)[0]!.svg.match(/<text[^>]*class="se-chord"[^>]*>/)![0];
      return { x: Number(tag.match(/ x="([-\d.]+)"/)![1]), y: Number(tag.match(/ y="([-\d.]+)"/)![1]) };
    }
  });

  it('the click box follows the symbol', () => {
    const font = loadFont(DEFAULT_MUSIC_FONT);
    const box = (score: Score) => pageChordBoxes(renderScorePages(score, { paper: 'a4' }, { font: DEFAULT_MUSIC_FONT })[0]!.layout, font).find((b) => b.addr === 'bar1.beat1')!;
    const before = box(chart());
    const after = box(moved);
    expect(after.x - before.x).toBeCloseTo(units(2), 3);
    expect(after.y - before.y).toBeCloseTo(units(-1.5), 3);
  });
});
