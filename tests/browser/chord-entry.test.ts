import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-326: chord entry is a mode. C (or the Chords button) puts the chord field on beat 1, focused,
 * Space writes and moves to the next beat, Shift+Tab goes back, Enter writes and finishes. A jazz
 * chart's main verb used to be reachable only by double-clicking the empty band above the staff.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

async function openScore(id: string): Promise<Page> {
  const page = await stack.browser.newPage();
  await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sheet');
  return page;
}

interface Doc {
  score: { harmony: { barId: string; chords: { onset: number; text: string }[] }[]; bars: { id: string; number: number }[] };
}

function chordsByBar(): Record<number, string[]> {
  const doc = stack.cli(['open', 'e2e-chord-entry']) as Doc;
  const out: Record<number, string[]> = {};
  for (const h of doc.score.harmony) {
    const bar = doc.score.bars.find((b) => b.id === h.barId)!.number;
    out[bar] = h.chords.map((c) => c.text);
  }
  return out;
}

describe('chord entry mode (SIB2-326)', () => {
  it('types a line of chords with the keyboard only', async () => {
    stack.cli(['new', '--id', 'e2e-chord-entry', '--title', 'Chords', '--key', 'C', '--bars', '4']);
    stack.cli(['note', 'add', 'e2e-chord-entry', 'bar1.beat1', '--pitch', 'C5', '--dur', '4']);
    const page = await openScore('e2e-chord-entry');
    try {
      await page.locator('.sheet').first().focus();
      await page.keyboard.press('c');
      const field = page.getByLabel('Chord symbol');
      await field.waitFor({ timeout: 5_000 });
      // The field already has the keyboard: no click first.
      await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Chord symbol');

      // Each Space writes, then the field moves: wait for the new beat to arrive before typing into it.
      const at = (addr: string) => expect.poll(() => page.locator('.insp-addr').textContent()).toBe(addr);
      await page.keyboard.type('Dmi7');
      await page.keyboard.press('Space');
      await at('bar1.beat2');
      await page.keyboard.press('Space'); // beat 2 left empty
      await at('bar1.beat3');
      await page.keyboard.type('G7');
      await page.keyboard.press('Space');
      await at('bar1.beat4');
      await page.keyboard.press('Space'); // beat 4 left empty
      await at('bar2.beat1');
      await page.keyboard.type('Cmaj7');
      await page.keyboard.press('Enter');

      // Beats 1 and 3 of bar 1, beat 1 of bar 2, as the CLI reads them back.
      await expect.poll(() => (chordsByBar()[2] ?? []).length).toBe(1);
      const bars = chordsByBar();
      expect(bars[1]).toEqual(['Dmi7', 'G7']);
      expect(bars[2]).toEqual(['Cmaj7']);
    } finally {
      await page.close();
    }
  });

  it('Ctrl+Right jumps to beat 1 of the next bar and Ctrl+Left back to the bar before (SIB2-342)', async () => {
    stack.cli(['new', '--id', 'e2e-chord-bars', '--title', 'Chords', '--key', 'C', '--bars', '4']);
    const page = await openScore('e2e-chord-bars');
    try {
      await page.locator('.sheet').first().focus();
      await page.keyboard.press('c');
      await page.getByLabel('Chord symbol').waitFor({ timeout: 5_000 });
      const at = (addr: string) => expect.poll(() => page.locator('.insp-addr').textContent()).toBe(addr);
      await at('bar1.beat1');
      await page.keyboard.press('Control+ArrowRight');
      await at('bar2.beat1');
      await page.keyboard.press('Space');
      await at('bar2.beat2');
      await page.keyboard.press('Control+ArrowRight');
      await at('bar3.beat1');
      await page.keyboard.press('Control+ArrowLeft');
      await at('bar2.beat1');
    } finally {
      await page.close();
    }
  });
});
