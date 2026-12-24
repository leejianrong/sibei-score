import { STAFF_SPACE } from '@sibei/layout';
import type { LayoutPage } from '@sibei/layout';
import { onsetOfBeat } from '@sibei/model';
import type { Id, Score } from '@sibei/model';
import { barAt, pageBarBoxes } from './bar-hit.js';
import { findItem } from './hit-test.js';
import type { ItemBox, Point } from './hit-test.js';
import { moveOps, selectionOps } from './selection.js';
import type { Operation } from './api.js';

/**
 * Dragging a note on the sheet (SIB2-307), the pure half: where a drag would land, and the ops it would send.
 *
 * Two gestures, decided by where the pointer is. Over another place in the music (another beat, bar or staff) the grabbed
 * notes **move** there; staying on their own beat, the drag is vertical and **re-pitches** them a step per half staff
 * space. Both are ordinary ops (`moveOps`, `selectionOps` 'step'), so a drag is one batch, one undo, and anything it does
 * the CLI can do with `sbscore batch`.
 */

/** A staff step on the page: half a staff space. */
export const DRAG_STEP = STAFF_SPACE / 2;

/** How far a pointer must travel (screen pixels) before a press is a drag and not a click. */
export const DRAG_THRESHOLD_PX = 5;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type DragPlan =
  | { kind: 'none' }
  | { kind: 'pitch'; steps: number; ghost: Box }
  | { kind: 'move'; staff: number; voice: number; bar: number; onset: number; ghost: Box };

export interface DragInput {
  score: Score;
  page: LayoutPage;
  boxes: readonly ItemBox[];
  /** The note under the pointer when it went down. */
  anchor: Id;
  start: Point;
  now: Point;
}

/** The item under the drag's pointer: in the bar and staff it is over, the one nearest across, preferring the grabbed voice. */
function dropItem(input: DragInput, voice: number, grabbed: ItemBox): { box: ItemBox; bar: number; onset: number; staff: number; voice: number } | null {
  const bars = pageBarBoxes(input.page);
  // A pointer dragged well above or below a staff is still over its bars: fall back to the grabbed note's own staff row.
  const barHit = barAt(bars, input.now) ?? barAt(bars, { x: input.now.x, y: grabbed.y + grabbed.height / 2 });
  if (barHit === null) return null;
  const centre = (box: ItemBox): number => box.x + box.width / 2;
  const here = input.boxes
    .filter((box) => box.staffIndex === barHit.staffIndex && box.x + box.width >= barHit.x && box.x <= barHit.x + barHit.width)
    .map((box) => ({ box, found: findItem(input.page, box.id) }))
    .filter((entry) => entry.found !== null && entry.found.barNumber === barHit.barNumber);
  const mine = here.filter((entry) => entry.found!.voice === voice);
  const pool = mine.length > 0 ? mine : here;
  let best: (typeof pool)[number] | null = null;
  for (const entry of pool) {
    if (best === null || Math.abs(centre(entry.box) - input.now.x) < Math.abs(centre(best.box) - input.now.x)) best = entry;
  }
  if (best === null) return null;
  const found = best.found!;
  return { box: best.box, bar: found.barNumber, onset: onsetOfBeat(found.item.beat, input.score.meta.time), staff: found.staffIndex + 1, voice: found.voice };
}

/** What dropping here would do; `none` when it would do nothing. */
export function planDrag(input: DragInput): DragPlan {
  const grabbed = input.boxes.find((box) => box.id === input.anchor);
  const at = findItem(input.page, input.anchor);
  if (grabbed === undefined || at === null) return { kind: 'none' };
  const from = { bar: at.barNumber, onset: onsetOfBeat(at.item.beat, input.score.meta.time), staff: at.staffIndex + 1 };

  const drop = dropItem(input, at.voice, grabbed);
  if (drop !== null && (drop.bar !== from.bar || drop.onset !== from.onset || drop.staff !== from.staff)) {
    const { box } = drop;
    return { kind: 'move', staff: drop.staff, voice: drop.voice, bar: drop.bar, onset: drop.onset, ghost: { x: box.x, y: box.y, width: box.width, height: box.height } };
  }
  const steps = Math.round((input.start.y - input.now.y) / DRAG_STEP);
  if (steps === 0) return { kind: 'none' };
  return { kind: 'pitch', steps, ghost: { x: grabbed.x, y: grabbed.y - steps * DRAG_STEP, width: grabbed.width, height: grabbed.height } };
}

/** The ops a plan sends for these notes (one batch), or none. */
export function dragOps(score: Score, ids: readonly Id[], anchor: Id, plan: DragPlan): Operation[] {
  if (plan.kind === 'pitch') return selectionOps(score, ids, { type: 'step', steps: plan.steps });
  if (plan.kind === 'move') return moveOps(score, ids, anchor, plan) ?? [];
  return [];
}

/** What a screen reader hears when a drag lands. */
export function dragWords(plan: DragPlan, count: number): string {
  const notes = count === 1 ? 'note' : 'notes';
  if (plan.kind === 'pitch') return `${count} ${notes} moved ${Math.abs(plan.steps)} ${Math.abs(plan.steps) === 1 ? 'step' : 'steps'} ${plan.steps > 0 ? 'up' : 'down'}`;
  if (plan.kind === 'move') return `${count} ${notes} moved to bar ${plan.bar}`;
  return '';
}
