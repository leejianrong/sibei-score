import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-311 end to end: the Chord symbols panel's checkbox draws a guitar diagram over each chord that has a shape,
 * the CLI reads the same setting, and turning it off puts the sheet back. Not checked: whether a guitarist would play
 * the shapes shown, which the unit tests only check for correct notes.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

async function openPanel(page: Page, title: string): Promise<void> {
  // Setup panels sit under Settings (SIB2-328): open the ones around it too.
  await page.evaluate(() => {
    for (const panel of document.querySelectorAll<HTMLDetailsElement>('details.rail-panel')) panel.open = true;
  });
  void title;
}

describe('guitar chord diagrams in the browser', () => {
  it('draws and removes diagrams from the checkbox, and the CLI sees the setting', async () => {
    const id = 'e2e-diagrams';
    stack.cli(['new', '--id', id, '--title', 'Diagrams', '--key', 'C', '--bars', '4']);
    stack.cli(['note', 'add', id, 'bar1.beat1', '--pitch', 'C5', '--dur', '4']);
    for (const [bar, text] of [[1, 'Cmaj7'], [2, 'Am7'], [3, 'G7alt']] as const) stack.cli(['chord', 'set', id, `bar${bar}.beat1`, '--text', text]);

    const page = await stack.browser.newPage();
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      expect(await page.locator('.sheet .se-diagram').count()).toBe(0);

      await openPanel(page, 'Chord symbols');
      await page.getByLabel('Print guitar chord diagrams').check();
      // Two of the three chords have a shape; G7alt has none and is simply left bare.
      await expect.poll(() => page.locator('.sheet .se-diagram').count()).toBe(2);
      const shown = stack.cli(['show', id]) as { projection: string };
      expect(shown.projection).toContain('chord diagrams: shown');

      await page.getByLabel('Print guitar chord diagrams').uncheck();
      await expect.poll(() => page.locator('.sheet .se-diagram').count()).toBe(0);
      expect((stack.cli(['show', id]) as { projection: string }).projection).not.toContain('chord diagrams');
    } finally {
      await page.close();
    }
  }, 60_000);

  it('the CLI flag sets and clears the setting', () => {
    const id = 'e2e-diagrams-cli';
    stack.cli(['new', '--id', id, '--title', 'CLI', '--key', 'C', '--bars', '2']);
    stack.cli(['chord', 'set', id, 'bar1.beat1', '--text', 'Dm7']);
    stack.cli(['meta', 'set', id, '--chord-diagrams', 'on']);
    expect((stack.cli(['show', id]) as { projection: string }).projection).toContain('chord diagrams: shown');
    stack.cli(['meta', 'set', id, '--chord-diagrams', 'off']);
    expect((stack.cli(['show', id]) as { projection: string }).projection).not.toContain('chord diagrams');
  });
});
