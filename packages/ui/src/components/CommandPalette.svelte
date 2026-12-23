<script lang="ts">
  /**
   * The command palette (SIB2-308): Ctrl/⌘ K, type, Enter. Lists the registry in `../lib/commands.ts`, each with the keys
   * it has now (`../lib/keymap.ts`), and runs the chosen one through the open chart (`../lib/palette-host.ts`) or, for a
   * route, by moving the hash. Closed by Escape or a click outside; focus goes back to where it was.
   */
  import { onDestroy } from 'svelte';
  import { COMMANDS, needsChart, searchCommands } from '../lib/commands.js';
  import type { Command } from '../lib/commands.js';
  import { BINDINGS, chordsOf, formatChord } from '../lib/keymap.js';
  import { chartHost } from '../lib/palette-host.js';

  interface Props {
    onclose: () => void;
  }
  const { onclose }: Props = $props();

  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let query = $state('');
  let chosen = $state(0);
  let input = $state<HTMLInputElement | null>(null);

  const available = COMMANDS.filter((command) => !needsChart(command) || chartHost() !== null);
  const results = $derived(searchCommands(available, query));
  const activeId = $derived(results[chosen] === undefined ? undefined : `command-${results[chosen]!.id}`);
  $effect(() => {
    input?.focus();
  });
  $effect(() => {
    // A shorter list keeps the highlight on a row that exists.
    if (chosen >= results.length) chosen = Math.max(0, results.length - 1);
  });
  onDestroy(() => {
    if (opener !== null && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
  });

  function keysOf(command: Command): string {
    if (command.target.kind !== 'action') return '';
    const action = command.target.action;
    return BINDINGS.some((binding) => binding.action === action) ? chordsOf(action).map(formatChord).join(', ') : '';
  }

  function run(command: Command): void {
    onclose();
    if (command.target.kind === 'route') {
      window.location.hash = command.target.hash;
      return;
    }
    // After the dialog has gone and focus is back, so a revealed panel keeps the focus it is given.
    queueMicrotask(() => chartHost()?.run(command));
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      chosen = results.length === 0 ? 0 : (chosen + 1) % results.length;
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      chosen = results.length === 0 ? 0 : (chosen - 1 + results.length) % results.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const command = results[chosen];
      if (command !== undefined) run(command);
    }
  }

  $effect(() => {
    document.querySelector(`[data-command-index="${chosen}"]`)?.scrollIntoView({ block: 'nearest' });
  });
</script>

<div class="scrim" role="presentation" onclick={onclose}></div>
<div class="palette" role="dialog" aria-modal="true" aria-label="Command palette" data-testid="command-palette">
  <input
    bind:this={input}
    bind:value={query}
    class="query"
    type="text"
    role="combobox"
    aria-label="Search commands"
    aria-expanded="true"
    aria-controls="palette-results"
    aria-activedescendant={activeId}
    placeholder="Type a command, an op (note.set) or a shortcut name"
    autocomplete="off"
    spellcheck="false"
    onkeydown={keydown}
  />
  <ul id="palette-results" role="listbox" aria-label="Commands">
    {#each results as command, index (command.id)}
      <li
        id={`command-${command.id}`}
        role="option"
        aria-selected={index === chosen}
        class:chosen={index === chosen}
        data-command-index={index}
        data-command={command.id}
      >
        <button type="button" tabindex="-1" onclick={() => run(command)} onmousemove={() => (chosen = index)}>
          <span class="title">{command.title}</span>
          <span class="group">{command.group}</span>
          {#if keysOf(command) !== ''}<kbd>{keysOf(command)}</kbd>{/if}
        </button>
      </li>
    {:else}
      <li class="none" role="presentation">No command matches “{query}”.</li>
    {/each}
  </ul>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.35);
    z-index: 50;
  }
  .palette {
    position: fixed;
    z-index: 51;
    top: 12vh;
    left: 50%;
    transform: translateX(-50%);
    width: min(600px, calc(100vw - 32px));
    max-height: 70vh;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--panel);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: 10px;
    box-shadow: var(--sheet-shadow);
    overflow: hidden;
  }
  .query {
    font: inherit;
    font-size: 15px;
    padding: 14px 18px;
    border: 0;
    border-bottom: 1px solid var(--rule);
    background: transparent;
    color: var(--ink);
    outline: none;
  }
  .query:focus-visible {
    box-shadow: inset 0 -2px 0 var(--accent);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 6px;
    overflow-y: auto;
  }
  li button {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: baseline;
    gap: 10px;
    width: 100%;
    padding: 8px 12px;
    border-radius: 6px;
    font-size: 13px;
    cursor: pointer;
  }
  li.chosen button {
    background: var(--panel-2);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .title {
    flex: 1;
  }
  .group {
    font-size: 11px;
    color: var(--ink-faint);
  }
  kbd {
    font: inherit;
    font-size: 11px;
    border: 1px solid var(--rule);
    border-radius: 3px;
    padding: 0 5px;
    background: var(--panel-2);
    color: var(--ink-soft);
  }
  .none {
    padding: 14px 12px;
    font-size: 13px;
    color: var(--ink-soft);
  }
</style>
