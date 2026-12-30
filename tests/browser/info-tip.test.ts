import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Score } from '@sibei/model';
import { barTarget, firstNoteTarget } from './support/geometry.js';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-319: the rail says what a chart is in one line and keeps the explanation one interaction away.
 * The (i) is a real button with a name, opens by keyboard, and closes on Esc.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

describe('rail declutter (SIB2-319)', () => {
  it('shows key, time and bars in one line, and the rest behind a keyboard-reachable (i)', async () => {
    const id = 'info-tip';
    stack.cli(['new', '--id', id, '--title', 'Tips', '--key', 'C', '--bars', '8']);
    const page = await stack.browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');

      const line = page.locator('.facts-line');
      await expect.poll(() => line.textContent()).toMatch(/C.*4\/4.*8 bars/);
      // The id and the version are not on the surface.
      expect(await page.locator('.rail').innerText()).not.toContain('version v');

      const tip = page.getByRole('button', { name: 'About this chart' });
      await tip.focus();
      await page.keyboard.press('Enter');
      const card = page.locator('.tip-card:popover-open');
      await expect.poll(() => card.count()).toBe(1);
      expect(await card.textContent()).toContain(id);

      await page.keyboard.press('Escape');
      await expect.poll(() => page.locator('.tip-card:popover-open').count()).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('keeps explanatory sentences out of every open rail panel (SIB2-320)', async () => {
    const id = 'panel-notes';
    stack.cli(['new', '--id', id, '--title', 'Notes', '--key', 'C', '--bars', '4']);
    const page = await stack.browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await page.evaluate(() => document.querySelectorAll('details.rail-panel').forEach((d) => ((d as HTMLDetailsElement).open = true)));
      const text = await page.locator('.rail-scroll').innerText();
      expect(text).not.toContain('logged, undoable');
      expect(text).not.toContain('render choice');
      expect(await page.locator('.rail-scroll p.control-note').count()).toBe(0);
      // Each panel that explains itself has exactly one (i), in its header.
      expect(await page.locator('details.rail-panel[data-panel="Tempo"] > summary .tip-btn').count()).toBe(1);
    } finally {
      await page.close();
    }
  });

  it('keeps field explanations out of the inspectors until asked (SIB2-322)', async () => {
    const id = 'inspector-notes';
    stack.cli(['new', '--id', id, '--title', 'Inspect', '--key', 'C', '--bars', '4']);
    stack.cli(['note', 'add', id, 'bar1.beat1', '--pitch', 'C5', '--dur', '4']);
    const { score } = stack.cli(['open', id]) as { score: Score };
    const page = await stack.browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      const sheet = page.locator('.sheet').first();
      const pane = page.getByTestId('selected-pane');

      const note = firstNoteTarget(score);
      let box = (await sheet.boundingBox())!;
      await sheet.click({ position: { x: note.cx * box.width, y: note.cy * box.height } });
      await expect.poll(() => pane.getByText('Duration', { exact: true }).count()).toBeGreaterThan(0);
      const noteText = await pane.innerText();
      expect(noteText).not.toContain('Applies at once');
      expect(noteText).not.toContain('Shift-click a second note');

      // The Slur field sits behind More (SIB2-329) and names its (i); opening it gives the sentence.
      await pane.locator('details.insp-more > summary').click();
      await pane.locator('.field-head', { hasText: 'Slur' }).locator('.tip-btn').click();
      await expect.poll(() => page.locator('.tip-card:popover-open').textContent()).toContain('Shift-click a second note');
      await page.keyboard.press('Escape');

      const bar = barTarget(score, 2);
      box = (await sheet.boundingBox())!;
      await sheet.click({ position: { x: bar.cx * box.width, y: bar.cy * box.height } });
      await page.getByLabel('Rehearsal letter').waitFor();
      const barText = await pane.innerText();
      expect(barText).not.toContain('Later bars renumber');
      expect(barText).not.toContain('even short of the grid');
    } finally {
      await page.close();
    }
  });
});
