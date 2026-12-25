import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { firstChordTarget } from './support/geometry.js';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-313 end to end: select a chord, press the arrows in the inspector, and the symbol moves on the sheet, is
 * still the thing under the pointer, and the CLI reads the same offset. A jsdom test would pass while the arrows
 * did nothing, so this boots the stack and drives a real browser.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

/** The chord symbol's baseline-left on the sheet, from the engraved SVG itself. */
async function chordPlace(page: Page): Promise<{ x: number; y: number }> {
  const el = page.locator('.sheet text.se-chord').first();
  const [x, y] = await Promise.all([el.getAttribute('x'), el.getAttribute('y')]);
  return { x: Number(x), y: Number(y) };
}

describe('nudging a chord in the browser', () => {
  it('moves the symbol with the arrows, shows the offset, and Reset puts it back', async () => {
    const id = 'e2e-nudge';
    stack.cli(['new', '--id', id, '--title', 'Nudge', '--key', 'C', '--bars', '4']);
    stack.cli(['note', 'add', id, 'bar1.beat1', '--pitch', 'C5', '--dur', '4']);
    stack.cli(['chord', 'set', id, 'bar1.beat1', '--text', 'Dm7']);
    const opened = stack.cli(['open', id]) as { score: Parameters<typeof firstChordTarget>[0] };
    const chord = firstChordTarget(opened.score);

    const page = await stack.browser.newPage();
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      const home = await chordPlace(page);

      const sheet = page.locator('.sheet').nth(chord.pageIndex);
      const box = await sheet.boundingBox();
      if (box === null) throw new Error('the sheet has no box on screen');
      await sheet.click({ position: { x: chord.cx * box.width, y: chord.cy * box.height } });
      await page.getByLabel('Chord symbol').waitFor({ timeout: 5_000 });
      await expect.poll(() => page.getByTestId('nudge-readout').innerText()).toBe('in place');

      await page.getByRole('button', { name: 'Nudge right' }).click();
      await expect.poll(() => page.getByTestId('nudge-readout').innerText()).toBe('+0.5, 0');
      await page.getByRole('button', { name: 'Nudge up' }).click();
      await expect.poll(() => page.getByTestId('nudge-readout').innerText()).toBe('+0.5, -0.5');

      // The sheet repainted: the symbol is right of and above where it was (SVG y grows downward).
      await expect.poll(async () => (await chordPlace(page)).x).toBeGreaterThan(home.x);
      await expect.poll(async () => (await chordPlace(page)).y).toBeLessThan(home.y);

      // The CLI reads the same offset from the same store.
      const shown = stack.cli(['show', id]) as { projection: string };
      expect(shown.projection).toMatch(/nudge chord-\d+ \+0\.5,-0\.5/);

      await page.getByRole('button', { name: 'Reset' }).click();
      await expect.poll(() => page.getByTestId('nudge-readout').innerText()).toBe('in place');
      await expect.poll(async () => (await chordPlace(page)).x).toBe(home.x);
      await expect.poll(async () => (await chordPlace(page)).y).toBe(home.y);
    } finally {
      await page.close();
    }
  }, 60_000);
});
