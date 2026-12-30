import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRailPanels } from './support/rail.js';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-314 in a real browser: save a part view from the Part panel, see the sheet re-break to its bars to a line, and find
 * the export link pointing at the view. The CLI reads back what the browser wrote, so the two surfaces cannot disagree.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

const systems = (page: import('playwright').Page): Promise<number> => page.locator('.sheet .se-stafflines').count().then((n) => n / 5);

describe('saved part views (SIB2-314)', () => {
  it('saves a view with its own bars to a line, previews it, and exports it by name', async () => {
    const id = 'e2e-part-view';
    stack.cli(['new', '--id', id, '--title', 'Parts', '--bars', '8']);
    const page = await stack.browser.newPage();
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await openRailPanels(page);
      const before = await systems(page);

      await page.getByLabel('Name of the part view').fill('Alto sax');
      await page.getByLabel('Bars to a line for the part view').selectOption('8');
      await page.getByRole('button', { name: 'Keep part view' }).click();

      // The view is chosen once saved: the sheet breaks where it says, and the export link names it.
      await expect.poll(() => systems(page)).toBe(1);
      expect(before).toBeGreaterThan(1);
      await expect
        .poll(() => page.locator('a.export').getAttribute('href'))
        .toContain('view=Alto%20sax');

      const shown = stack.cli(['show', id]) as { projection: string };
      expect(shown.projection).toContain('part view: "Alto sax"');

      // Switching back to no saved view restores the chart's own lines; removing it clears the store.
      await page.getByLabel('Saved view').selectOption('');
      await expect.poll(() => systems(page)).toBe(before);
      await page.getByLabel('Saved view').selectOption('Alto sax');
      await page.getByRole('button', { name: 'Remove part view' }).click();
      await expect.poll(() => page.getByLabel('Saved view').count()).toBe(0);
      expect((stack.cli(['show', id]) as { projection: string }).projection).not.toContain('part view:');
    } finally {
      await page.close();
    }
  });

  it('says a part is read-only where the sheet is, and Back to concert returns to editing (SIB2-332)', async () => {
    const id = 'e2e-part-banner';
    stack.cli(['new', '--id', id, '--title', 'Banner', '--bars', '4']);
    const page = await stack.browser.newPage();
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      expect(await page.locator('.part-banner').count()).toBe(0);

      await page.getByLabel('Instrument part').selectOption('bb-trumpet');
      await expect.poll(() => page.locator('.part-banner').count()).toBe(1);
      expect(await page.locator('.part-banner').textContent()).toContain('read-only');
      // No raw API route printed under the Export link any more.
      expect(await page.getByText('/v1/scores/').count()).toBe(0);

      await page.getByRole('button', { name: 'Back to concert' }).click();
      await expect.poll(() => page.locator('.part-banner').count()).toBe(0);
      expect(await page.getByRole('button', { name: 'Note input' }).count()).toBe(1);
    } finally {
      await page.close();
    }
  });
});
