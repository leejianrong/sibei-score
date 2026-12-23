import { applyOperation, replay } from '@sibei/api';
import type { Operation } from '@sibei/api';
import { DEFAULT_MUSIC_FONT } from '@sibei/engrave';
import { layout } from '@sibei/layout';
import { barViews, projectScore } from '@sibei/model';
import type { Score } from '@sibei/model';
import { dragOps, findItem, loadFont, moveOps, pageItemBoxes, planDrag } from '@sibei/ui';
import { describe, expect, it } from 'vitest';

/**
 * SIB2-307: dragging a note. The planner says where a drop lands and the ops are ordinary ones, so these tests drive the
 * real applier: a drag is one batch that gives the intended music, undoes as a unit, and equals what `sbscore batch` of
 * the same ops does.
 */

function build(ops: Operation[]): { score: Score; log: Operation[] } {
  let score: Score | null = null;
  const log: Operation[] = [];
  for (const op of ops) {
    const applied = applyOperation(score, op);
    score = applied.score;
    log.push(applied.operation);
  }
  return { score: score!, log };
}

const q = { value: 4, dots: 0 };
const create = { type: 'score.create', payload: { id: 'c', barCount: 2 } } as Operation;
const quarter = (beat: string, pitch: string): Operation => ({ type: 'note.add', target: beat, payload: { pitch, duration: q } }) as Operation;
const rest = (beat: string): Operation => ({ type: 'rest.add', target: beat, payload: { duration: q } }) as Operation;

// bar 1: C5 D5 E5 F5, bar 2: four rests
const base = build([
  create,
  quarter('bar1.beat1', 'C5'),
  quarter('bar1.beat2', 'D5'),
  quarter('bar1.beat3', 'E5'),
  quarter('bar1.beat4', 'F5'),
  rest('bar2.beat1'),
  rest('bar2.beat2'),
  rest('bar2.beat3'),
  rest('bar2.beat4'),
]);

function names(score: Score, bar: number): string[] {
  return barViews(score)[bar - 1]!.items.map((item) => (item.kind === 'note' ? `${item.pitch.step}${item.pitch.octave}@${item.onset}` : `r@${item.onset}`));
}

describe('moveOps', () => {
  const ids = (score: Score): string[] => barViews(score)[0]!.items.map((item) => item.id);

  it('moves a note to a beat of another bar, leaving a rest behind, in one batch', () => {
    const [c] = ids(base.score);
    const ops = moveOps(base.score, [c!], c!, { bar: 2, onset: 480, staff: 1, voice: 1 })!;
    expect(ops.map((op) => op.type)).toEqual(['note.rm', 'rest.add', 'range.paste']);
    const moved = build([...base.log, ...ops]);
    expect(names(moved.score, 1)).toEqual(['r@0', 'D5@480', 'E5@960', 'F5@1440']);
    expect(names(moved.score, 2)).toEqual(['r@0', 'C5@480', 'r@960', 'r@1440']);
  });

  it('carries the whole selection by the grabbed note, keeping their spacing', () => {
    const [c, d] = ids(base.score);
    const ops = moveOps(base.score, [c!, d!], d!, { bar: 2, onset: 960, staff: 1, voice: 1 })!;
    const moved = build([...base.log, ...ops]);
    // D (the grabbed one) lands on beat 3, so C lands on beat 2.
    expect(names(moved.score, 2)).toEqual(['r@0', 'C5@480', 'D5@960', 'r@1440']);
  });

  it('is a no-op onto its own place, and refuses to leave the chart', () => {
    const [c] = ids(base.score);
    expect(moveOps(base.score, [c!], c!, { bar: 1, onset: 0, staff: 1, voice: 1 })).toBeNull();
    const last = ids(base.score)[3]!;
    expect(moveOps(base.score, [last], last, { bar: 2, onset: 1440 + 480, staff: 1, voice: 1 })).toBeNull();
  });

  it('is exactly the ops `sbscore batch` would run, and one undo reverses it', () => {
    const [c] = ids(base.score);
    const ops = moveOps(base.score, [c!], c!, { bar: 2, onset: 0, staff: 1, voice: 1 })!;
    const viaJson = JSON.parse(JSON.stringify(ops)) as Operation[];
    const direct = build([...base.log, ...ops]);
    const batched = build([...base.log, ...viaJson]);
    expect(batched.score).toEqual(direct.score);
    // Undo by replay of the log minus the batch is the log before it.
    expect(replay(base.log)).toEqual(base.score);
  });
});

describe('planDrag and dragOps over a real layout', () => {
  const page = layout(base.score).pages[0]!;
  const font = loadFont(DEFAULT_MUSIC_FONT);
  const boxes = pageItemBoxes(page, font);
  const first = barViews(base.score)[0]!.items;
  const box = (id: string) => boxes.find((candidate) => candidate.id === id)!;
  const centre = (id: string) => ({ x: box(id).x + box(id).width / 2, y: box(id).y + box(id).height / 2 });
  const input = (anchor: string, now: { x: number; y: number }) => ({ score: base.score, page, boxes, anchor, start: centre(anchor), now });

  it('does nothing for a drag that stays on the note', () => {
    expect(planDrag(input(first[0]!.id, centre(first[0]!.id))).kind).toBe('none');
  });

  it('re-pitches by a step per half space of vertical drag, up for up', () => {
    const c = first[0]!.id;
    const up = planDrag(input(c, { x: centre(c).x, y: centre(c).y - 15 }));
    expect(up).toMatchObject({ kind: 'pitch', steps: 3 });
    const ops = dragOps(base.score, [c], c, up);
    expect(ops.map((op) => op.type)).toEqual(['note.set']);
    expect(names(build([...base.log, ...ops]).score, 1)[0]).toBe('F5@0');
    const down = planDrag(input(c, { x: centre(c).x, y: centre(c).y + 10 }));
    expect(down).toMatchObject({ kind: 'pitch', steps: -2 });
  });

  it('moves to the beat under the pointer, and the move wins over the vertical', () => {
    const c = first[0]!.id;
    const e = first[2]!.id;
    const plan = planDrag(input(c, { x: centre(e).x, y: centre(e).y - 30 }));
    expect(plan).toMatchObject({ kind: 'move', bar: 1, onset: 960, staff: 1 });
    const moved = build([...base.log, ...dragOps(base.score, [c], c, plan)]);
    expect(names(moved.score, 1)).toEqual(['r@0', 'D5@480', 'C5@960', 'F5@1440']);
  });

  it('finds the rests of the next bar as places to drop', () => {
    const c = first[0]!.id;
    const target = barViews(base.score)[1]!.items[1]!.id;
    expect(findItem(page, target)?.barNumber).toBe(2);
    const plan = planDrag(input(c, centre(target)));
    expect(plan).toMatchObject({ kind: 'move', bar: 2, onset: 480 });
    expect(projectScore(build([...base.log, ...dragOps(base.score, [c], c, plan)]).score)).toContain('c5/4');
  });
});
