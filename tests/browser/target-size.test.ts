import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './support/stack.js';

/** SIB2-336: every visible control is at least 24 CSS px each way (WCAG 2.2 AA 2.5.8), on a desktop and a phone. */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

describe('target size (SIB2-336)', () => {
  it('has no control under 24px on the chart screen at 1440 and 390 wide', async () => {
    stack.cli(['new', '--id', 'e2e-targets', '--title', 'Targets', '--key', 'Db', '--bars', '8']);
    stack.cli(['note', 'add', 'e2e-targets', 'bar1.beat1', '--pitch', 'Db5', '--dur', '4']);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      const page = await stack.browser.newPage({ viewport: { width, height } });
      try {
        await page.goto(stack.scoreUrl('e2e-targets'), { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.sheet');
        // Open everything the rail holds, the way a person looking for a control would.
        await page.evaluate(() => {
          for (const panel of document.querySelectorAll<HTMLDetailsElement>('details')) panel.open = true;
        });
        const small = await page.evaluate(() => {
          const out: string[] = [];
          for (const el of document.querySelectorAll<HTMLElement>('button, a[href], input, select, summary, [role=button]')) {
            if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file')) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
            if (rect.width < 24 || rect.height < 24) out.push(`${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)} ${Math.round(rect.width)}x${Math.round(rect.height)}`);
          }
          return out;
        });
        expect(small, `at ${width}px`).toEqual([]);
      } finally {
        await page.close();
      }
    }
  });
});
