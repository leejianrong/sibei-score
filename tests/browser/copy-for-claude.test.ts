import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Score } from '@sibei/model';
import { barTarget, firstNoteTarget } from './support/geometry.js';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-301: "Copy for Claude" puts the selected bars on the clipboard as a prompt, the text view with the real
 * addresses. Over a live stack, with the real clipboard.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

describe('Copy for Claude (SIB2-301)', () => {
  it('copies the bars of a selected note and of a selected bar, and nothing is offered with no selection', async () => {
    const id = 'copy-claude';
    stack.cli(['new', '--id', id, '--title', 'Quote', '--key', 'C', '--bars', '4']);
    stack.cli(['note', 'add', id, 'bar1.beat1', '--pitch', 'C5', '--dur', '4']);
    stack.cli(['chord', 'set', id, 'bar1.beat1', '--text', 'Cmaj7']);
    const { score, version } = stack.cli(['open', id]) as { score: Score; version: number };
    const context = await stack.browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      expect(await page.getByRole('button', { name: 'Copy for Claude' }).count()).toBe(0);

      const sheet = page.locator('.sheet').first();
      const note = firstNoteTarget(score);
      let box = (await sheet.boundingBox())!;
      await sheet.click({ position: { x: note.cx * box.width, y: note.cy * box.height } });
      await page.getByRole('button', { name: 'Copy for Claude' }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Bar 1 of "Quote"');
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toContain(`version ${version}`);
      expect(copied).toContain('Cmaj7');
      expect(copied).toContain(`sbscore show ${id} --bars 1`);
      await expect.poll(() => page.getByRole('button', { name: 'Copied' }).count()).toBe(1);

      const bar = barTarget(score, 3);
      box = (await sheet.boundingBox())!;
      await sheet.click({ position: { x: bar.cx * box.width, y: bar.cy * box.height } });
      await page.getByRole('button', { name: 'Copy for Claude' }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Bar 3 of "Quote"');
    } finally {
      await context.close();
    }
  });
});
