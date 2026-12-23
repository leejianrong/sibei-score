import type { Command } from './commands.js';

/**
 * The seam between the command palette (mounted once, in `App.svelte`, so Ctrl+K works on every page) and the score
 * view (which owns the chart the commands act on). An open chart registers itself here and unregisters when it goes;
 * with none registered the palette offers only the commands that need no chart.
 */
export interface ChartHost {
  /** Do what the command says on the open chart; it announces itself when it cannot (nothing selected, read-only). */
  run(command: Command): void;
}

let host: ChartHost | null = null;

export function registerChartHost(next: ChartHost): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

export function chartHost(): ChartHost | null {
  return host;
}
