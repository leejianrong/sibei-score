import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Score } from '@sibei/model';
import { nthNoteTarget } from './support/geometry.js';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-307: dragging a note on the sheet. Along the staff it moves to the beat under the pointer, straight up or down it
 * re-pitches, a drag is one undo step (the CLI's `undo` reverses it whole), and a press without travel is still a click.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

interface Doc {
  score: Score;
}
const notes = (id: string): string[] =>
  (stack.cli(['open', id]) as Doc).score.parts[0]!.staves[0]!.bars[0]!.voices[0]!.items.map((item) =>
    'pitch' in item ? `${item.pitch.step}${item.pitch.octave}@${item.onset}` : `rest@${item.onset}`,
  );

async function setup(id: string) {
  stack.cli(['new', '--id', id, '--title', 'Drag', '--key', 'C', '--bars', '2']);
  for (const [beat, pitch] of [[1, 'C5'], [2, 'D5'], [3, 'E5'], [4, 'F5']] as const) {
    stack.cli(['note', 'add', id, `bar1.beat${beat}`, '--pitch', pitch, '--dur', '4']);
  }
  const { score } = stack.cli(['open', id]) as Doc;
  const page = await stack.browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sheet');
  const box = (await page.locator('.sheet').first().boundingBox())!;
  // The four quarters of bar 1, by place: C5 is note 0, D5 1, E5 2, F5 3.
  const at = (pitch: string) => {
    const target = nthNoteTarget(score, ['C5', 'D5', 'E5', 'F5'].indexOf(pitch));
    return { x: box.x + target.cx * box.width, y: box.y + target.cy * box.height };
  };
  return { page, at };
}

describe('dragging a note (SIB2-307)', () => {
  it('moves a note to another beat as one undoable step', async () => {
    const id = 'drag-move';
    const { page, at } = await setup(id);
    try {
      const from = at('C5');
      const to = at('E5');
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move((from.x + to.x) / 2, to.y, { steps: 5 });
      await page.mouse.move(to.x, to.y, { steps: 5 });
      await page.getByTestId('drag-preview').waitFor({ timeout: 5_000 });
      expect(await page.getByTestId('drag-preview').getAttribute('data-kind')).toBe('move');
      await page.mouse.up();
      await expect.poll(() => notes(id), { timeout: 15_000 }).toEqual(['rest@0', 'D5@480', 'C5@960', 'F5@1440']);
      stack.cli(['undo', id]);
      expect(notes(id)).toEqual(['C5@0', 'D5@480', 'E5@960', 'F5@1440']);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('re-pitches a note dragged straight up, and still selects on a plain click', async () => {
    const id = 'drag-pitch';
    const { page, at } = await setup(id);
    try {
      const from = at('C5');
      const to = at('E5');
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x, to.y, { steps: 8 });
      expect(await page.getByTestId('drag-preview').getAttribute('data-kind')).toBe('pitch');
      await page.mouse.up();
      await expect.poll(() => notes(id)[0], { timeout: 15_000 }).toBe('E5@0');
      stack.cli(['undo', id]);
      expect(notes(id)[0]).toBe('C5@0');

      // A press that goes nowhere is the click it always was: it picks the note.
      await page.mouse.click(from.x, from.y);
      await page.locator('.hit.selected').first().waitFor({ timeout: 10_000 });
      expect(await page.getByTestId('drag-preview').count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('cancels with Escape and changes nothing', async () => {
    const id = 'drag-cancel';
    const { page, at } = await setup(id);
    try {
      const from = at('C5');
      const to = at('F5');
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.getByTestId('drag-preview').waitFor({ timeout: 5_000 });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect.poll(() => page.getByTestId('drag-preview').count()).toBe(0);
      expect(notes(id)).toEqual(['C5@0', 'D5@480', 'E5@960', 'F5@1440']);
    } finally {
      await page.close();
    }
  }, 60_000);
});
