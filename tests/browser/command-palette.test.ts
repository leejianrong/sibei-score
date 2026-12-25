import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './support/stack.js';

/**
 * SIB2-308: Ctrl+K opens a searchable palette over the keymap, the rail and the ops, and a shortcut can be rebound
 * from the `?` overlay and survives a reload.
 */

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, 90_000);

afterAll(async () => {
  await stack?.stop();
});

describe('the command palette and remappable shortcuts (SIB2-308)', () => {
  it('opens on Ctrl+K, finds a panel by name, and takes focus into it', async () => {
    const id = 'palette-panel';
    stack.cli(['new', '--id', id, '--title', 'Palette', '--key', 'C', '--bars', '4']);
    const page = await stack.browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await page.keyboard.press('Control+k');
      const palette = page.getByTestId('command-palette');
      await palette.waitFor({ timeout: 5_000 });
      await page.getByLabel('Search commands').fill('transpose');
      await page.getByRole('option', { name: /Transpose the chart/ }).waitFor();
      await page.keyboard.press('Enter');
      await palette.waitFor({ state: 'hidden', timeout: 5_000 });
      await expect.poll(() => page.evaluate(() => (document.querySelector('details[data-panel="Transpose"]') as HTMLDetailsElement).open)).toBe(true);
      expect(await page.evaluate(() => document.activeElement?.closest('details')?.getAttribute('data-panel'))).toBe('Transpose');
    } finally {
      await page.close();
    }
  });

  it('lists an op by its name, and tells the person what to select first when nothing is', async () => {
    const id = 'palette-op';
    stack.cli(['new', '--id', id, '--title', 'Palette', '--key', 'C', '--bars', '4']);
    const page = await stack.browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await page.keyboard.press('Control+k');
      await page.getByLabel('Search commands').fill('fermata.set');
      await page.getByRole('option', { name: /Add a fermata/ }).click();
      await expect.poll(() => page.getByTestId('a11y-status').textContent()).toContain('Pick a note or rest first');
    } finally {
      await page.close();
    }
  });

  it('rebinds note input from the ? overlay, refuses a clash, and keeps the choice across a reload', async () => {
    const id = 'palette-rebind';
    stack.cli(['new', '--id', id, '--title', 'Rebind', '--key', 'C', '--bars', '4']);
    const page = await stack.browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(stack.scoreUrl(id), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await page.keyboard.press('?');
      const overlay = page.getByTestId('shortcuts');
      await overlay.waitFor({ timeout: 5_000 });
      await overlay.getByRole('button', { name: 'Change the key for: Start note input (at the selected note or bar)' }).click();
      await page.keyboard.press('Space'); // Play's key: refused
      await expect.poll(() => overlay.getByRole('alert').textContent()).toContain('already');
      await page.keyboard.press('i');
      await expect.poll(() => overlay.getByRole('alert').count()).toBe(0);
      await page.keyboard.press('Escape');
      await overlay.waitFor({ state: 'hidden', timeout: 5_000 });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet');
      await page.locator('.sheet').first().focus();
      await page.keyboard.press('n');
      expect(await page.getByTestId('note-input-panel').count()).toBe(0);
      await page.keyboard.press('i');
      await page.getByTestId('note-input-panel').waitFor({ timeout: 10_000 });
    } finally {
      await page.close();
    }
  }, 60_000);
});
