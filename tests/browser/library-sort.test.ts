import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './support/stack.js';

/** SIB2-271: the library sorts (recent or title), remembers it, and keeps the terminal hint for the empty state. */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

describe('library sort and hint (SIB2-271)', () => {
  it('sorts by recent or title, remembers the choice, and drops the terminal hint', async () => {
    // Filter and sort appear once a library is long enough to need them (SIB2-333).
    for (const id of ['b1', 'b2', 'b3', 'b4']) stack.cli(['new', '--id', id, '--title', `Filler ${id}`, '--bars', '4']);
    await new Promise((resolve) => setTimeout(resolve, 1100)); // updatedAt has one-second resolution (SIB2-324)
    stack.cli(['new', '--id', 'aardvark', '--title', 'Aardvark', '--bars', '4']);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    stack.cli(['new', '--id', 'zebra', '--title', 'Zebra', '--bars', '4']);
    const page = await stack.browser.newPage();
    try {
      await page.goto(`${stack.uiUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.row');
      const names = async (): Promise<string[]> =>
        (await page.locator('.row .row-name > span:first-child').allInnerTexts()).filter((name) => name === 'Aardvark' || name === 'Zebra');
      expect(await names()).toEqual(['Zebra', 'Aardvark']);

      await page.getByLabel('Sort charts').selectOption('title');
      expect(await names()).toEqual(['Aardvark', 'Zebra']);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.row');
      expect(await names()).toEqual(['Aardvark', 'Zebra']);

      // With charts present the library no longer sends the reader to a terminal.
      expect(await page.getByText('author a chart in the terminal').count()).toBe(0);
    } finally {
      await page.close();
    }
  });
});
