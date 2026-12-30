import { readFileSync } from 'node:fs';
import { OPERATION_TYPES } from '@sibei/api';
import { BINDINGS, COMMANDS, RAIL_PANELS, needsChart, searchCommands } from '@sibei/ui';
import { describe, expect, it } from 'vitest';

/** SIB2-308: the palette reaches every op and every keymap action, and finds them by name. */

describe('the command registry', () => {
  it('reaches every client op, so a capability cannot lose its way in', () => {
    const reached = new Set(COMMANDS.flatMap((command) => command.ops));
    const missing = OPERATION_TYPES.filter((op) => !reached.has(op));
    expect(missing).toEqual([]);
    // And names no op the server does not have.
    for (const op of reached) expect([...OPERATION_TYPES, 'undo', 'redo'], op).toContain(op);
  });

  it('has a command for every keymap action but the palette itself', () => {
    const actions = COMMANDS.flatMap((command) => (command.target.kind === 'action' ? [command.target.action] : []));
    expect(actions.sort()).toEqual(BINDINGS.map((binding) => binding.action).filter((action) => action !== 'palette').sort());
  });

  it('lists exactly the rail panels the score view draws', () => {
    const source = readFileSync(new URL('../../packages/ui/src/components/ScoreView.svelte', import.meta.url), 'utf8');
    // Export is the stage bar's menu (SIB2-328), reached by the palette like a panel, so it is not a <RailPanel> any more.
    const drawn = [...source.matchAll(/<RailPanel title="([^"]+)"/g)].map((match) => match[1]!);
    expect(source).toContain('class="export-menu"');
    drawn.push('Export');
    expect([...RAIL_PANELS].sort()).toEqual([...new Set(drawn)].sort());
    for (const command of COMMANDS) if (command.target.kind === 'panel') expect(RAIL_PANELS, command.id).toContain(command.target.panel);
  });

  it('has unique ids', () => {
    const ids = COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('searching', () => {
  const titles = (query: string): string[] => searchCommands(COMMANDS, query).map((command) => command.title);

  it('finds a command by a word of its name, by a keyword, or by the op it reaches', () => {
    expect(titles('fermata')[0]).toMatch(/fermata/i);
    expect(titles('triplet')).toContain('Make a tuplet (triplet)');
    expect(titles('note.set').length).toBeGreaterThan(0);
    expect(titles('segno')[0]).toMatch(/navigation/i);
  });

  it('wants every word, ranks a title that starts with the word first, and returns everything for no query', () => {
    expect(titles('transpose key')).toContain('Transpose the chart');
    expect(titles('zzzz')).toEqual([]);
    expect(titles('undo')[0]).toBe('Undo');
    expect(searchCommands(COMMANDS, '  ')).toHaveLength(COMMANDS.length);
  });

  it('marks what needs an open chart', () => {
    expect(needsChart(COMMANDS.find((command) => command.id === 'route:library')!)).toBe(false);
    expect(needsChart(COMMANDS.find((command) => command.id === 'action:undo')!)).toBe(true);
  });
});
