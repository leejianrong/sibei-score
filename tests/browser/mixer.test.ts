import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-312: the Mixer panel lists each part that sounds and the chords, mute and solo toggle, the choice is kept in
 * the browser for that chart, and a chart with nothing to hear shows no panel. It checks the controls and the stored
 * choice, not the sound: no test here, or anywhere in CI, has heard the oscillators.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

/** Rail panels keep their own open state across a reload, so open it only when it is shut. */
async function openMixer(page: import('playwright').Page): Promise<void> {
  const panel = page.locator('details', { has: page.locator('summary', { hasText: 'Mixer' }) });
  if (!(await panel.evaluate((el) => (el as HTMLDetailsElement).open))) await panel.locator('summary').first().click();
}

describe('the mixer', () => {
  it('lists the lead and the chords, toggles mute and solo, and remembers them on reload', async () => {
    const id = 'e2e-mixer';
    stack.cli(['new', '--id', id, '--title', 'Mixer', '--key', 'C', '--bars', '2']);
    stack.cli(['note', 'add', id, 'bar1.beat1', '--pitch', 'C5', '--dur', '4']);
    stack.cli(['chord', 'set', id, 'bar1.beat1', '--text', 'Cmaj7']);

    const page = await stack.browser.newPage();
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await openMixer(page);
      const rows = page.locator('.mix-row');
      await expect.poll(() => rows.count()).toBe(2);
      const names = await rows.locator('.mix-name').allInnerTexts();
      expect(names).toEqual(['Part 1', 'Chords']);

      const lead = names[0]!;
      const mute = page.getByRole('button', { name: `Mute ${lead}` });
      const solo = page.getByRole('button', { name: `Solo ${lead}` });
      await expect.poll(() => mute.getAttribute('aria-pressed')).toBe('false');
      await mute.click();
      await expect.poll(() => mute.getAttribute('aria-pressed')).toBe('true');
      await solo.click();
      await expect.poll(() => solo.getAttribute('aria-pressed')).toBe('true');
      await page.getByLabel('Sound of Chords').selectOption('square');
      await page.getByLabel('Volume of Chords').fill('0.2');

      // Kept in this browser for this chart: a reload brings the same choices back.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await openMixer(page);
      await expect.poll(() => page.getByRole('button', { name: `Mute ${lead}` }).getAttribute('aria-pressed')).toBe('true');
      expect(await page.getByRole('button', { name: `Solo ${lead}` }).getAttribute('aria-pressed')).toBe('true');
      expect(await page.getByLabel('Sound of Chords').inputValue()).toBe('square');
      expect(await page.getByLabel('Volume of Chords').inputValue()).toBe('0.2');

      // Another chart has its own mix.
      const other = 'e2e-mixer-other';
      stack.cli(['new', '--id', other, '--title', 'Other', '--key', 'C', '--bars', '2']);
      stack.cli(['note', 'add', other, 'bar1.beat1', '--pitch', 'C5', '--dur', '4']);
      await page.goto(stack.scoreUrl(other), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await openMixer(page);
      await expect.poll(() => page.locator('.mix-row').count()).toBe(1);
      expect(await page.getByRole('button', { name: `Mute ${lead}` }).getAttribute('aria-pressed')).toBe('false');
    } finally {
      await page.close();
    }
  }, 90_000);

  it('shows no panel for a chart with nothing to play', async () => {
    const id = 'e2e-mixer-empty';
    stack.cli(['new', '--id', id, '--title', 'Empty', '--key', 'C', '--bars', '2']);
    const page = await stack.browser.newPage();
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      expect(await page.locator('summary', { hasText: 'Mixer' }).count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);
});
