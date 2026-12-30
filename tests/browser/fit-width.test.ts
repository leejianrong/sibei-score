import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-331: the sheet fits the window it is in. At 1024 wide it used to be clipped on the right with the toolbar cut off;
 * now the zoom starts at whatever fits (up to 100%), Fit puts it back after a manual zoom, the panel hides, and the bars
 * above the sheet stay in view as the page scrolls.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

describe('fit width and the hidden panel (SIB2-331)', () => {
  it('fits a 1024-wide window, refits on request, and gives the sheet the whole width when the panel hides', async () => {
    stack.cli(['new', '--id', 'e2e-fit', '--title', 'Fit', '--bars', '8']);
    const page = await stack.browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await page.goto(stack.scoreUrl('e2e-fit'), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');

      const fits = async (): Promise<boolean> =>
        page.evaluate(() => {
          const sheet = document.querySelector('.sheet')!.getBoundingClientRect();
          const play = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Play')?.getBoundingClientRect();
          return sheet.right <= window.innerWidth && (play?.right ?? 0) <= window.innerWidth;
        });
      expect(await fits()).toBe(true);
      const zoomText = async (): Promise<string> => ((await page.locator('.zoom .val').textContent()) ?? '').trim();
      const fitted = await zoomText();
      expect(Number.parseInt(fitted)).toBeLessThan(100);

      // A manual step leaves fit mode; Fit returns to it.
      await page.getByRole('button', { name: 'Zoom in' }).click();
      expect(await zoomText()).not.toBe(fitted);
      await page.getByRole('button', { name: 'Fit', exact: true }).click();
      await expect.poll(zoomText).toBe(fitted);

      // Hiding the panel hands its width to the sheet.
      await page.getByRole('button', { name: 'Hide panel' }).click();
      await expect.poll(async () => Number.parseInt(await zoomText())).toBeGreaterThan(Number.parseInt(fitted));
      expect(await page.locator('.rail').isVisible()).toBe(false);
      await page.getByRole('button', { name: 'Show panel' }).click();
      expect(await page.locator('.rail').isVisible()).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('keeps the stage bar in view while the page scrolls (it is sticky only if the stage is not a scroll container)', async () => {
    stack.cli(['new', '--id', 'e2e-fit-long', '--title', 'Long', '--bars', '64']);
    const page = await stack.browser.newPage({ viewport: { width: 1280, height: 700 } });
    try {
      await page.goto(stack.scoreUrl('e2e-fit-long'), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await page.locator('.sheet').first().focus();
      await page.keyboard.press('n');
      const panel = page.getByTestId('note-input-panel');
      await panel.waitFor();
      await page.evaluate(() => window.scrollTo(0, 600));
      await page.waitForTimeout(300);
      const top = (await panel.boundingBox())!.y;
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThan(120);
    } finally {
      await page.close();
    }
  });
});
