import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * SIB2-336: the text colours the chrome uses clear WCAG 2.2 AA (4.5:1) on every surface it sits on, in both themes.
 * The stage background (--ground) is the hard one: the toolbar text sits there, and grey that passes on a panel can fail on it.
 */

const css = readFileSync(new URL('../../packages/ui/src/app.css', import.meta.url), 'utf8');

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[match[1]!] = match[2]!;
  return out;
}

const darkAt = css.indexOf('@media (prefers-color-scheme: dark)');
const light = tokens(css.slice(0, darkAt));
const dark = { ...light, ...tokens(css.slice(darkAt)) };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('chrome text contrast (SIB2-336)', () => {
  for (const [name, theme] of [['light', light], ['dark', dark]] as const) {
    for (const text of ['ink', 'ink-soft', 'ink-faint', 'accent', 'flag', 'danger']) {
      for (const surface of ['ground', 'panel', 'panel-2']) {
        it(`${name}: ${text} on ${surface} is at least 4.5:1`, () => {
          expect(ratio(theme[text]!, theme[surface]!)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});
