import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-264: the rail's document-level panels are collapsible. A fresh load shows the primary ones open (Export,
 * Part, Staves) and the setup ones collapsed; a person's choice survives a reload.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

describe('collapsible rail panels (SIB2-264)', () => {
  it('starts with setup behind Settings, Export in the stage bar, and remembers a toggle across a reload', async () => {
    const id = 'rail-panels';
    stack.cli(['new', '--id', id, '--title', 'Panels', '--key', 'C', '--bars', '8']);
    const page = await stack.browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');

      const open = (name: string) => page.locator(`details.rail-panel[data-panel="${name}"]`).evaluate((el) => (el as HTMLDetailsElement).open);
      // All the setup is behind one closed Settings heading (SIB2-328); Export is a menu in the stage bar, one click away.
      expect(await open('Settings')).toBe(false);
      expect(await open('Title block')).toBe(false);
      expect(await open('Transpose')).toBe(false);
      const summary = page.locator('.export-menu > summary');
      expect((await summary.boundingBox())!.y).toBeLessThan(200);
      await summary.click();
      expect(await page.locator('a.export').isVisible()).toBe(true);

      await page.locator('details.rail-panel[data-panel="Settings"] > summary').click();
      await page.locator('details.rail-panel[data-panel="Title block"] > summary').click();
      expect(await open('Title block')).toBe(true);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      expect(await open('Settings')).toBe(true);
      expect(await open('Title block')).toBe(true);
      expect(await open('Transpose')).toBe(false);
    } finally {
      await page.close();
    }
  });
});
