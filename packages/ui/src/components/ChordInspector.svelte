<script lang="ts">
  /**
   * Editing a chord symbol — V5e. The sibling of `Inspector.svelte`: a click on a chord opens this
   * in edit mode, a click on the empty band above a bar opens it in add mode for that beat (Q32).
   *
   * **The grammar validates as you type, and never blocks.** `@sibei/music` parses the text on every
   * keystroke: a symbol it reads shows what it reads and previews the real engraving (the same
   * `chordSymbol` the sheet draws with), and one it cannot read says so — but Save is *never*
   * disabled for it, because unparseable text is stored verbatim and flagged, not rejected
   * (ADR-0012). Teaching that in the UI is the whole point of showing the flag rather than an error.
   *
   * **Save owns no version.** Like the note inspector, it hands the text up; `ScoreView` knows the
   * version, submits `chord.set`/`chord.rm` to the one write path, and owns the 409 reload.
   */
  import InfoTip from './InfoTip.svelte';
  import { chordSymbol, serialise } from '@sibei/engrave';
  import { formatChord, parseChord } from '@sibei/music';
  import { untrack } from 'svelte';
  import { CLI_BINARY } from '../lib/branding.js';

  export interface ChordSelection {
    /** `bar3.beat1` — the beat this chord is anchored to (ADR-0007, Q32). */
    addr: string;
    mode: 'add' | 'edit';
    /** The verbatim text to seed the field with; empty in add mode. */
    text: string;
    barNumber: number;
    beat: number;
    /** Whether the root's spelling is pinned against transposition (ADR-0017). V6e. */
    spellingPinned: boolean;
    /** Where it was moved by hand, in staff spaces; null when it sits where layout put it (SIB2-313). */
    nudge: { dx: number; dy: number } | null;
  }

  interface Props {
    chord: ChordSelection;
    conflict: boolean;
    saving: boolean;
    error: string | null;
    onsave: (text: string, spellingPinned: boolean) => void;
    /** Chord entry: write what was typed and move to the next beat (1) or the previous one (-1) (SIB2-326). */
    onadvance: (text: string, spellingPinned: boolean, step: 1 | -1 | 'bar' | '-bar') => void;
    /** Chord entry is on: the field walks beat to beat and the header says so. */
    entry: boolean;
    onremove: () => void;
    /** Move the symbol to this absolute offset in staff spaces; 0, 0 puts it back (`nudge.set`). */
    onnudge: (dx: number, dy: number) => void;
    ondeselect: () => void;
    onreload: () => void;
  }

  const { chord, conflict, saving, error, onsave, onadvance, entry, onremove, onnudge, ondeselect, onreload }: Props = $props();

  /** One press of an arrow, in staff spaces: half a space, which is a visible move without being a jump. */
  const NUDGE_STEP = 0.5;
  const offset = $derived(chord.nudge ?? { dx: 0, dy: 0 });
  const shift = (dx: number, dy: number): void => onnudge(offset.dx + dx, offset.dy + dy);
  const sign = (n: number): string => (n > 0 ? `+${n}` : String(n));

  // Seeded once from the selection: `ScoreView` keys a fresh `ChordInspector` per selected chord
  // (on mode+addr), so this never needs to react to a *different* chord arriving in place — only to
  // the keystrokes below. `untrack` says so, matching the note inspector.
  let text = $state(untrack(() => chord.text));
  let spellingPinned = $state(untrack(() => chord.spellingPinned));

  // The live reading. Recomputed each keystroke; nothing here is stored or sent — it only says what
  // the grammar makes of the text so far.
  const reading = $derived.by(() => {
    const trimmed = text.trim();
    if (trimmed === '') return { state: 'empty' as const };
    const parsed = parseChord(trimmed);
    if (parsed === null) return { state: 'flagged' as const };
    if (parsed.kind === 'no-chord') return { state: 'ok' as const, canonical: 'N.C.', note: 'no chord — the bar is unharmonised' };
    const canonical = formatChord(parsed);
    return {
      state: 'ok' as const,
      canonical,
      note: canonical === trimmed ? null : `reads as ${canonical}`,
    };
  });

  // The preview is the *real* engraving: the same `chordSymbol` the sheet composes, so what the
  // field promises is exactly what lands on the page. Only drawn for text the grammar reads.
  const preview = $derived.by(() => {
    if (reading.state !== 'ok') return null;
    const element = chordSymbol({ text: text.trim(), x: 6, y: 30, size: 24, plain: false });
    return serialise(element);
  });

  // The field takes the keyboard the moment a chord is picked, so typing never lands on the sheet (SIB2-326).
  let field = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (field !== null && !conflict) field.focus();
  });

  function onFieldKey(event: KeyboardEvent): void {
    if (saving) return;
    if (event.key === 'Enter') {
      save();
    } else if (event.key === ' ' || (event.key === 'Tab' && !event.shiftKey)) {
      // A chord symbol has no spaces, so Space is free to mean "next beat"; outside chord entry Tab keeps its job.
      if (!entry && event.key === 'Tab') return;
      event.preventDefault();
      onadvance(text.trim(), spellingPinned, 1);
    } else if (event.key === 'Tab' && event.shiftKey && entry) {
      event.preventDefault();
      onadvance(text.trim(), spellingPinned, -1);
    } else if (entry && (event.ctrlKey || event.metaKey) && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      onadvance(text.trim(), spellingPinned, event.key === 'ArrowRight' ? 'bar' : '-bar');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      ondeselect();
    }
  }

  function save(): void {
    // Trimmed, but never validated-away: the server stores whatever this is and flags it if it must.
    onsave(text.trim(), spellingPinned);
  }
</script>

<div class="chord-insp">
  <div class="insp-head">
    <span class="insp-kind"><b>{entry ? 'Chord entry' : chord.mode === 'add' ? 'New chord' : 'Chord'}</b>{entry ? '' : ' selected'}</span>
    <span class="insp-addr">{chord.addr}</span>
  </div>

  {#if conflict}
    <div class="conflict">
      <span class="headline">This chart changed elsewhere.</span>
      <span class="body">
        Someone — or another tab — saved a newer version while this was open. Your edit here was
        never sent. Reload to see the current chart, then try the edit again.
      </span>
      <button type="button" class="btn-reload" onclick={onreload}>Reload chart</button>
    </div>
  {:else}
    <div class="field">
      <span class="field-head"><span class="field-label">Symbol</span><InfoTip label="What this does"><p>A chord anchors to a beat, so two chords can share a bar. Save submits <code>chord.set</code>, the same op <code>{CLI_BINARY} chord set</code> sends.</p></InfoTip></span>
      <input
        class="chord-input"
        class:bad={reading.state === 'flagged'}
        aria-label="Chord symbol"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        bind:this={field}
        value={text}
        oninput={(event) => (text = (event.currentTarget as HTMLInputElement).value)}
        onkeydown={onFieldKey}
      />
    </div>

    {#if entry}
      <p class="entry-keys"><kbd>Space</kbd> next beat · <kbd>⇧Tab</kbd> back · <kbd>Ctrl →</kbd> next bar · <kbd>Enter</kbd> done · <kbd>Esc</kbd> exit</p>
    {/if}

    {#if reading.state === 'ok'}
      <div class="verdict">
        <span class="tag ok">reads</span>
        {#if reading.note !== null}<span class="desc">{reading.note}</span>{/if}
      </div>
      <div class="preview">
        <span class="plabel">Engraves as</span>
        <span class="engraved">{@html preview}</span>
      </div>
    {:else if reading.state === 'flagged'}
      <div class="verdict">
        <span class="tag flag">flagged</span>
        <span class="desc">
          Not a chord the grammar reads — it will be stored <b>verbatim</b> and flagged for review,
          never rejected.
        </span>
      </div>
    {/if}

    {#if chord.mode === 'edit'}
      <div class="field">
        <span class="field-head"><span class="field-label">Nudge</span><InfoTip label="What this does"><p>Moves the symbol from where layout put it, half a staff space a press. It stays put through a re-layout and prints. Submits <code>nudge.set</code>, the same op <code>{CLI_BINARY} nudge</code> sends.</p></InfoTip></span>
        <div class="nudge-row">
          <div class="nudge-pad" role="group" aria-label="Arrows that move the symbol">
            <button type="button" class="nudge-up" aria-label="Nudge up" disabled={saving} onclick={() => shift(0, -NUDGE_STEP)}>↑</button>
            <button type="button" class="nudge-left" aria-label="Nudge left" disabled={saving} onclick={() => shift(-NUDGE_STEP, 0)}>←</button>
            <button type="button" class="nudge-down" aria-label="Nudge down" disabled={saving} onclick={() => shift(0, NUDGE_STEP)}>↓</button>
            <button type="button" class="nudge-right" aria-label="Nudge right" disabled={saving} onclick={() => shift(NUDGE_STEP, 0)}>→</button>
          </div>
          <span class="nudge-readout" data-testid="nudge-readout">{chord.nudge === null ? 'in place' : `${sign(offset.dx)}, ${sign(offset.dy)}`}</span>
          <button type="button" class="nudge-reset" disabled={saving || chord.nudge === null} onclick={() => onnudge(0, 0)}>Reset</button>
        </div>
      </div>
    {/if}

    <div class="pin-row">
<label class="pin">
      <input
        type="checkbox"
        checked={spellingPinned}
        onchange={(event) => (spellingPinned = (event.currentTarget as HTMLInputElement).checked)}
      />
      <span class="pin-text">
        Pin spelling</span>
    </label>
<InfoTip label="What this does"><p>Keeps this root through a transpose. Off, the destination key decides it.</p></InfoTip>
</div>

    {#if error !== null}
      <p class="field-error">{error}</p>
    {/if}

    <div class="insp-actions">
      <button type="button" class="btn btn-save" disabled={saving || text.trim() === ''} onclick={save}>
        {saving ? 'Saving…' : chord.mode === 'add' ? 'Add' : 'Save'}
      </button>
      {#if chord.mode === 'edit'}
        <button type="button" class="btn btn-rm" disabled={saving} onclick={onremove}>Remove</button>
      {:else}
        <button type="button" class="btn btn-cancel" disabled={saving} onclick={ondeselect}>Cancel</button>
      {/if}
    </div>

  {/if}
</div>

<style>
  .nudge-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .nudge-pad {
    display: grid;
    grid-template-columns: repeat(3, 26px);
    grid-template-rows: repeat(2, 24px);
    gap: 2px;
  }
  .nudge-pad button {
    padding: 0;
    font: inherit;
    font-size: 13px;
    line-height: 1;
    color: var(--ink);
    background: var(--panel);
    border: 1px solid var(--rule);
    border-radius: 3px;
    cursor: pointer;
  }
  .nudge-pad button:hover:not(:disabled) {
    background: var(--panel-2);
  }
  .nudge-pad button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .nudge-up { grid-column: 2; grid-row: 1; }
  .nudge-left { grid-column: 1; grid-row: 2; }
  .nudge-down { grid-column: 2; grid-row: 2; }
  .nudge-right { grid-column: 3; grid-row: 2; }
  .nudge-readout {
    flex: 1;
    font-family: var(--ui);
    font-size: 11.5px;
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  .nudge-reset {
    font: inherit;
    font-size: 12px;
    padding: 3px 8px;
    color: var(--ink-soft);
    background: none;
    border: 1px solid var(--rule);
    border-radius: 3px;
    cursor: pointer;
  }
  .nudge-reset:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .chord-insp {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .insp-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  .insp-kind {
    font-size: 12.5px;
    color: var(--ink);
  }
  .insp-kind b {
    font-weight: 600;
  }
  .insp-addr {
    font-size: 12px;
    color: var(--ink-faint);
    font-variant-numeric: tabular-nums;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .field-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .field-label {
    font-size: 12px;
    letter-spacing: 0.01em;
    text-transform: none;
    color: var(--ink-faint);
  }
  .field-error {
    font-size: 12px;
    color: var(--flag);
    margin: 0;
  }

  .chord-input {
    background: var(--panel-2);
    border: 1px solid var(--rule);
    border-left: 2px solid var(--accent);
    padding: 9px 11px;
    font-size: 16px;
    font-family: var(--ui);
    color: var(--ink);
    width: 100%;
  }
  .chord-input:focus {
    border-color: var(--accent);
    outline: none;
  }
  .chord-input.bad {
    border-left-color: var(--flag);
  }

  .verdict {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: 11.5px;
    line-height: 1.5;
  }
  .tag {
    font-size: 12px;
    letter-spacing: 0.01em;
    text-transform: none;
    padding: 2px 6px;
    white-space: nowrap;
  }
  .tag.ok {
    color: var(--accent);
    background: var(--accent-wash);
  }
  .tag.flag {
    color: var(--flag);
    background: var(--flag-wash);
  }
  .desc {
    color: var(--ink-soft);
  }

  /* A swatch of the printed page: always white paper, in both themes, because that is what the PDF
     is. Pinned rather than themed so the ink below reads the same everywhere. */
  .preview {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    background: #ffffff;
    border: 1px solid var(--rule-soft);
  }
  .plabel {
    font-size: 12px;
    letter-spacing: 0.01em;
    text-transform: none;
    color: #6b6f77;
  }
  /* The preview is real engraver markup; force the ink dark so it never dims to the dark theme's
     ground — the swatch is white paper, not the panel. */
  .engraved {
    color: #15171c;
  }
  .engraved :global(svg) {
    display: block;
    height: 34px;
    width: auto;
    overflow: visible;
  }
  .engraved :global(svg text),
  .engraved :global(svg tspan) {
    fill: #15171c !important;
  }

  .insp-actions {
    display: flex;
    gap: 8px;
    margin-top: 2px;
  }
  .btn {
    flex: 1;
    padding: 9px 10px;
    font-size: 12px;
    letter-spacing: 0.01em;
    text-transform: none;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
    font-family: var(--ui);
  }
  .btn:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .btn-save {
    background: var(--accent);
    color: var(--on-accent);
  }
  .btn-save:hover:not(:disabled) {
    filter: brightness(1.08);
  }
  .btn-cancel,
  .btn-rm {
    background: transparent;
    border-color: var(--rule);
    color: var(--ink-soft);
  }
  .btn-cancel:hover:not(:disabled) {
    border-color: var(--ink-faint);
    color: var(--ink);
  }
  .btn-rm:hover:not(:disabled) {
    border-color: var(--flag);
    color: var(--flag);
  }


  /* The spelling pin (V6e, ADR-0017), the chord twin of the note inspector's. */
  .pin-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 9px;
  }
  .pin-row > .pin {
    flex: 1;
  }
  .pin {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    cursor: pointer;
  }
  .pin input {
    margin: 2px 0 0;
    width: 15px;
    height: 15px;
    flex: none;
    accent-color: var(--accent);
    cursor: pointer;
  }
  .pin-text {
    font-size: 12.5px;
    color: var(--ink);
    line-height: 1.4;
  }

  .conflict {
    background: var(--flag-wash);
    border-left: 2px solid var(--flag);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: 12px;
    line-height: 1.55;
  }
  .conflict .headline {
    color: var(--ink);
    font-weight: 600;
  }
  .conflict .body {
    color: var(--ink-soft);
  }
  .conflict .btn-reload {
    align-self: flex-start;
    background: var(--flag);
    color: #fff;
    border: 0;
    padding: 8px 14px;
    font-size: 11.5px;
    letter-spacing: 0.01em;
    text-transform: none;
    font-weight: 600;
    cursor: pointer;
  }
  .entry-keys {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--ink-3, #5a5a5a);
  }
  .entry-keys kbd {
    font: inherit;
    border: 1px solid var(--rule, #c9c6bd);
    border-radius: 3px;
    padding: 0 4px;
  }
</style>
