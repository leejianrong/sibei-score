<script lang="ts">
  /**
   * The `?` overlay: every keyboard shortcut of the score view in one place. No behaviour of its own beyond closing,
   * and no list of its own either: the rows are generated from `../lib/keymap.ts`, the same table `ScoreView.svelte`
   * dispatches keys through, so a binding cannot exist without being listed here (`tests/unit/ui-keymap.test.ts`).
   */
  import { onDestroy } from 'svelte';
  import { chordOfEvent, isCustomised, resetAllShortcuts, resetShortcut, setShortcut, shortcutGroups, subscribeShortcuts } from '../lib/keymap.js';
  import type { ChartAction } from '../lib/keymap.js';

  interface Props {
    onclose: () => void;
  }
  const { onclose }: Props = $props();

  // The rows are the chords in force now, so they are read again whenever one changes (SIB2-308).
  let version = $state(0);
  $effect(() => subscribeShortcuts(() => version++));
  const GROUPS = $derived.by(() => {
    void version;
    return shortcutGroups();
  });
  const anyCustom = $derived.by(() => {
    void version;
    return GROUPS.some((group) => group.rows.some((row) => row[2] !== undefined && isCustomised(row[2])));
  });

  /** The action waiting for its new key, and why the last key was refused. */
  let capturing = $state<ChartAction | null>(null);
  let refused = $state<string | null>(null);

  function startCapture(action: ChartAction): void {
    capturing = action;
    refused = null;
  }

  // Focus goes into the dialog when it opens and back to where it was (else the sheet) when it closes (SIB2-269).
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let closeButton = $state<HTMLButtonElement | null>(null);
  $effect(() => {
    closeButton?.focus();
  });
  onDestroy(() => {
    const back = opener !== null && opener.isConnected && opener !== document.body ? opener : document.querySelector<HTMLElement>('.sheet');
    back?.focus({ preventScroll: true });
  });

  function keydown(event: KeyboardEvent): void {
    if (capturing !== null) {
      // The next key is the new shortcut, whatever it would have done; Escape gives up.
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        capturing = null;
        return;
      }
      const chord = chordOfEvent(event);
      if (chord === null) return;
      const result = setShortcut(capturing, [chord]);
      if (result.ok) {
        capturing = null;
        refused = null;
      } else refused = result.reason;
      return;
    }
    if (event.key === 'Escape' || event.key === '?') {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    }
  }
</script>

<svelte:window onkeydowncapture={keydown} />

<div class="scrim" role="presentation" onclick={onclose}></div>
<div class="dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" data-testid="shortcuts">
  <div class="top">
    <h2>Keyboard shortcuts</h2>
    <span class="top-actions">
      {#if anyCustom}<button type="button" class="close" onclick={resetAllShortcuts}>Reset all</button>{/if}
      <button type="button" class="close" aria-label="Close shortcuts" bind:this={closeButton} onclick={onclose}>Close</button>
    </span>
  </div>
  <p class="note">Press Change on a row, then the key you want. Your choices are kept in this browser.</p>
  {#if refused !== null}<p class="refused" role="alert">{refused}. Press another key, or Esc to keep the old one.</p>{/if}
  {#each GROUPS as group (group.title)}
    <h3>{group.title}</h3>
    {#if group.note !== undefined}<p class="note">{group.note}</p>{/if}
    <dl>
      {#each group.rows as [keys, what, action] (`${keys}|${what}`)}
        <dt><kbd>{capturing !== null && capturing === action ? 'Press a key…' : keys}</kbd></dt>
        <dd>
          {what}
          {#if action !== undefined}
            <button type="button" class="change" aria-label={`Change the key for: ${what}`} onclick={() => startCapture(action)}>Change</button>
            {#if isCustomised(action)}<button type="button" class="change" aria-label={`Reset the key for: ${what}`} onclick={() => resetShortcut(action)}>Reset</button>{/if}
          {/if}
        </dd>
      {/each}
    </dl>
  {/each}
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.35);
    z-index: 40;
  }
  .dialog {
    position: fixed;
    z-index: 41;
    top: 10vh;
    left: 50%;
    transform: translateX(-50%);
    width: min(560px, calc(100vw - 32px));
    max-height: 80vh;
    overflow-y: auto;
    box-sizing: border-box;
    padding: 18px 22px 22px;
    background: var(--panel);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: 10px;
    box-shadow: var(--sheet-shadow);
  }
  .top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 15px;
  }
  h3 {
    margin: 16px 0 6px;
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-faint);
  }
  .note {
    margin: 0 0 8px;
    font-size: 12px;
    color: var(--ink-soft);
    line-height: 1.5;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 6px 16px;
    margin: 0;
    font-size: 12px;
  }
  dt,
  dd {
    margin: 0;
  }
  dd {
    color: var(--ink-soft);
  }
  kbd {
    font: inherit;
    font-size: 11px;
    border: 1px solid var(--rule);
    border-radius: 3px;
    padding: 0 5px;
    background: var(--panel-2);
  }
  .top-actions {
    display: flex;
    gap: 8px;
  }
  .refused {
    margin: 0 0 8px;
    font-size: 12px;
    color: var(--flag);
  }
  .change {
    font: inherit;
    font-size: 11px;
    margin-left: 6px;
    padding: 0 6px;
    border: 1px solid var(--rule);
    border-radius: 4px;
    background: transparent;
    color: var(--ink-soft);
    cursor: pointer;
  }
  .close {
    font: inherit;
    font-size: 12px;
    border-radius: 6px;
    padding: 3px 10px;
    border: 1px solid var(--rule);
    background: transparent;
    color: var(--ink-soft);
    cursor: pointer;
  }
</style>
