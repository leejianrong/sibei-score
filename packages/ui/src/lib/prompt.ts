import { projectScore } from '@sibei/model';
import type { Score } from '@sibei/model';
import { CLI_BINARY } from './branding.js';

/**
 * "Copy for Claude" (SIB2-301): the bars a person has selected, quoted as a prompt an agent can act on. The body is
 * the text projection of exactly those bars — the same text `sbscore show <id> --bars 5-8` prints and the MCP
 * `read_score` tool returns, with the real addresses (`bar6.n2` is still bar 6) — so the agent can name what to change
 * without reading the whole chart. The person finishes the last line. Nothing here talks to a model or the network.
 */

export interface QuotedBars {
  first: number;
  last: number;
}

/** `5` or `5-8`, as the CLI's `--bars` and the MCP's `bars` argument spell it. */
export function barsLabel(bars: QuotedBars): string {
  return bars.first === bars.last ? String(bars.first) : `${bars.first}-${bars.last}`;
}

export function quotePrompt(score: Score, version: number, bars: QuotedBars): string {
  const label = barsLabel(bars);
  const title = score.meta.title === '' ? score.id : score.meta.title;
  return [
    `Bar${bars.first === bars.last ? '' : 's'} ${label} of "${title}" (chart ${score.id}, version ${version}):`,
    '',
    projectScore(score, { bars }),
    '',
    `Edit it with the sibei-score tools (read_score, edit_score at expectedVersion ${version}) or \`${CLI_BINARY}\`; ` +
      `\`${CLI_BINARY} show ${score.id} --bars ${label}\` prints the same view.`,
    '',
    'Change to make: ',
  ].join('\n');
}
