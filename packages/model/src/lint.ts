import { barViews } from './staves.js';
import type { Score } from './score.js';

/**
 * Authoring problems a person or an LLM would want pointed out, beyond what the review flags cover (SIB2-297).
 * `flaggedObjects` answers "what did the importer or the metre doubt"; this answers "does the chart hang
 * together": a hole in the chord line, a repeat that never closes, a chart that does not end. Each finding carries
 * an address a verb accepts. Advice only: nothing here refuses or repairs anything (ADR-0013).
 */
export interface LintFinding {
  rule: 'empty-bar' | 'unclosed-repeat' | 'stray-repeat-end' | 'no-final-barline';
  address: string;
  message: string;
}

export function lintScore(score: Score): LintFinding[] {
  const findings: LintFinding[] = [];
  const bars = barViews(score).filter((bar) => bar.number !== 0);
  if (bars.length === 0) return findings;

  // A hole in the harmony: only meaningful when most of the chart has chords, otherwise it is just unwritten.
  const withChords = bars.filter((bar) => bar.chords.length > 0).length;
  if (withChords >= bars.length / 2) {
    for (const bar of bars) {
      if (bar.chords.length === 0 && bar.items.length === 0) {
        findings.push({ rule: 'empty-bar', address: `bar${bar.number}`, message: `bar${bar.number} has no chord or notes, though most of the chart does` });
      }
    }
  }

  // Repeats open and close in pairs, in order.
  let open: number | null = null;
  for (const bar of bars) {
    if (bar.startBarline === 'repeat-start') {
      if (open !== null) {
        findings.push({ rule: 'unclosed-repeat', address: `bar${open}`, message: `the repeat opened at bar${open} is never closed before the next one opens at bar${bar.number}` });
      }
      open = bar.number;
    }
    if (bar.endBarline === 'repeat-end') {
      // A chart may begin a repeat at the top implicitly, so a bare closing repeat is only advice.
      if (open === null && !bars.some((other) => other.number < bar.number && other.startBarline === 'repeat-start')) {
        findings.push({ rule: 'stray-repeat-end', address: `bar${bar.number}`, message: `bar${bar.number} closes a repeat nothing opened; add a repeat start (barline set) or it repeats from bar1` });
      }
      open = null;
    }
  }
  if (open !== null) findings.push({ rule: 'unclosed-repeat', address: `bar${open}`, message: `the repeat opened at bar${open} is never closed` });

  const last = bars[bars.length - 1]!;
  if (last.endBarline !== 'final' && last.endBarline !== 'repeat-end') {
    findings.push({ rule: 'no-final-barline', address: `bar${last.number}`, message: `the last bar (bar${last.number}) does not end with a final barline; set one with barline set --end final` });
  }
  return findings;
}
