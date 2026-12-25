import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
});
