<script lang="ts">
  /**
   * The (i) behind which explanation lives (SIB2-319). A real button with an accessible name that opens a
   * native `popover`: keyboard reachable, closes on Esc or an outside click, works on touch (no hover-only
   * path). The surface carries the data; sentences that explain it sit here, one interaction away.
   */
  import type { Snippet } from 'svelte';

  interface Props {
    /** What the button is called to a screen reader, e.g. "About this chart". */
    label: string;
    children: Snippet;
  }

  const { label, children }: Props = $props();

  const id = `tip-${Math.random().toString(36).slice(2, 9)}`;
  let button: HTMLButtonElement | undefined = $state();
  let card: HTMLDivElement | undefined = $state();

  // The popover lives in the top layer, so it is placed from the button's box when it opens.
  function place(event: Event): void {
    if ((event as ToggleEvent).newState !== 'open' || !button || !card) return;
    const b = button.getBoundingClientRect();
    const width = Math.min(260, window.innerWidth - 16);
    card.style.width = `${width}px`;
    card.style.left = `${Math.max(8, Math.min(b.left, window.innerWidth - width - 8))}px`;
    card.style.top = `${b.bottom + 6}px`;
  }
</script>

<button type="button" class="tip-btn" bind:this={button} aria-label={label} popovertarget={id}>i</button>
<div {id} class="tip-card" popover="auto" role="note" bind:this={card} ontoggle={place}>
  {@render children()}
</div>

<style>
  .tip-btn {
    inline-size: 18px;
    block-size: 18px;
    flex: none;
    padding: 0;
    border: 1px solid var(--rule);
    border-radius: 50%;
    background: transparent;
    color: var(--ink-faint);
    font: italic 600 12px/1 var(--serif);
    cursor: pointer;
    /* Default hidden (SIB2-335): the explanation is one interaction away, so thirty (i) marks do not sit on the rail.
       It shows when the panel or field it belongs to is pointed at or focused, always on a touch screen, and on keyboard focus. */
    opacity: 0;
    transition: opacity 120ms ease;
  }
  :global(.rail-panel:hover) .tip-btn,
  :global(.rail-panel:focus-within) .tip-btn,
  :global(.field:hover) .tip-btn,
  :global(.field:focus-within) .tip-btn,
  :global(.field-head:hover) .tip-btn,
  :global(.insp-head:hover) .tip-btn,
  :global(.group:hover) .tip-btn,
  .tip-btn:hover,
  .tip-btn:focus-visible {
    opacity: 1;
  }
  @media (hover: none) {
    .tip-btn {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tip-btn {
      transition: none;
    }
  }
  .tip-btn:hover {
    color: var(--ink);
    border-color: var(--ink-soft);
  }
  .tip-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .tip-card {
    margin: 0;
    inset: auto;
    padding: 10px 12px;
    border: 1px solid var(--rule);
    border-radius: 4px;
    background: var(--paper);
    color: var(--ink);
    box-shadow: 0 6px 18px rgba(20, 18, 12, 0.16);
    font: 12px/1.5 var(--ui);
  }
  .tip-card :global(dl) {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 3px 12px;
    margin: 0;
  }
  .tip-card :global(dt) {
    color: var(--ink-soft);
  }
  .tip-card :global(dd) {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .tip-card :global(p) {
    margin: 0;
  }
  .tip-card :global(p + p) {
    margin-top: 6px;
  }
  .tip-card :global(b) {
    font-weight: 600;
  }
  .tip-card :global(code) {
    color: var(--accent);
    font-size: 12px;
  }
</style>
