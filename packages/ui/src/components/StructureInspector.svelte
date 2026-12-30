<script lang="ts" module>
  import InfoTip from './InfoTip.svelte';
  import { NAV_KINDS, NAV_SIGNS, NAV_TEXT } from '@sibei/model';
  import type { EndBarline, EndingRole, NavKind, StartBarline } from '@sibei/model';
  import type { BarStructure, LineBreakChoice, StructureEdits } from '../lib/structure-edits.js';

  /** The model's ending roles, worn as words a reader recognises (the approved V7c labels). */
  const ROLE_OPTIONS: { value: 'none' | EndingRole; label: string }[] = [
    { value: 'none', label: 'None' },
    { value: 'start-stop', label: '1 bar' },
    { value: 'start', label: 'Start' },
    { value: 'continue', label: 'Mid' },
    { value: 'stop', label: 'End' },
  ];

  type SignChoice = 'none' | 'segno' | 'coda' | 'both';
  const SIGN_OPTIONS: { value: SignChoice; label: string }[] = [
    { value: 'none', label: 'None' },
    { value: 'segno', label: 'Segno' },
    { value: 'coda', label: 'Coda' },
    { value: 'both', label: 'Both' },
  ];
  /** The jump texts, in the model's order; `''` is none. */
  const JUMP_KINDS = NAV_KINDS.filter((kind) => !NAV_SIGNS.includes(kind));
  const signOf = (nav: NavKind[]): SignChoice => {
    const segno = nav.includes('segno');
    const coda = nav.includes('coda');
    return segno && coda ? 'both' : segno ? 'segno' : coda ? 'coda' : 'none';
  };

  const BREAK_OPTIONS: { value: LineBreakChoice; label: string }[] = [
    { value: 'none', label: 'Automatic' },
    { value: 'after', label: 'Ends the line' },
    { value: 'join', label: 'Stays on line' },
  ];

  const START_OPTIONS: { value: StartBarline; label: string }[] = [
    { value: 'none', label: 'None' },
    { value: 'repeat-start', label: 'Repeat' },
  ];

  const END_OPTIONS: { value: EndBarline; label: string }[] = [
    { value: 'single', label: 'Single' },
    { value: 'double', label: 'Double' },
    { value: 'final', label: 'Final' },
    { value: 'repeat-end', label: 'Repeat' },
  ];
</script>

<script lang="ts">
  /**
   * The Structure panel — V7c. Selecting a bar (or its barline) on the sheet opens this, the
   * browser control for the section, barline and ending verbs V7a/V7b built for the CLI. It closes
   * the Q79 parity those slices booked as debt.
   *
   * Like the note `Inspector`, it never decides the version or owns conflict recovery: Each change calls
   * `onsave` with the bar's desired structure, and `ScoreView` turns the diff into the ops —
   * `section.set`/`section.rm`, `barline.set`, `ending.set`/`ending.rm` — and posts them as one
   * batch (one undoable unit). Mounted keyed on the bar number, so the seeds below never have to
   * notice a *different* bar arriving in place — only edits to this one.
   */
  import { untrack } from 'svelte';
  import SegmentedControl from './SegmentedControl.svelte';

  interface Props {
    bar: BarStructure;
    conflict: boolean;
    saving: boolean;
    error: string | null;
    onsave: (edits: StructureEdits) => void;
    /** Add an empty bar after this one, or remove this one (SIB2-186). */
    onaddbar: () => void;
    onrmbar: () => void;
    /** Text directions (SIB2-169): set one at a beat of this bar, or remove one by id. */
    onsettext: (beat: number, text: string, until: number | null) => void;
    onrmtext: (id: string) => void;
    ondeselect: () => void;
    onreload: () => void;
  }

  const { bar, conflict, saving, error, onsave, onaddbar, onrmbar, onsettext, onrmtext, ondeselect, onreload }: Props = $props();

  let letter = $state(untrack(() => bar.letter));
  let name = $state(untrack(() => bar.name));
  let start = $state(untrack(() => bar.startBarline));
  let end = $state(untrack(() => bar.endBarline));
  let role = $state<'none' | EndingRole>(untrack(() => bar.ending?.role ?? 'none'));
  let lineBreak = $state<LineBreakChoice>(untrack(() => bar.lineBreak));
  let sign = $state<SignChoice>(untrack(() => signOf(bar.nav)));
  let jump = $state<NavKind | ''>(untrack(() => bar.nav.find((kind) => !NAV_SIGNS.includes(kind)) ?? ''));
  let numbersInput = $state(untrack(() => (bar.ending === null ? '1' : bar.ending.numbers.join(', '))));
  let numbersError = $state<string | null>(null);
  let textBeat = $state('1');
  let textInput = $state('');
  let textUntil = $state('');
  const textUntilValid = $derived(
    textUntil.trim() === '' || (Number.isInteger(Number(textUntil)) && Number(textUntil) >= bar.barNumber),
  );
  const textBeatValid = $derived(Number.isFinite(Number(textBeat)) && Number(textBeat) >= 1);

  const startDisplay = (o: StartBarline): string => START_OPTIONS.find((x) => x.value === o)?.label ?? String(o);
  const endDisplay = (o: EndBarline): string => END_OPTIONS.find((x) => x.value === o)?.label ?? String(o);
  const roleDisplay = (o: 'none' | EndingRole): string => ROLE_OPTIONS.find((x) => x.value === o)?.label ?? String(o);

  /** `1` or `1, 2` → `[1]` / `[1, 2]`; the server normalises order and duplicates. */
  function parseNumbers(raw: string): number[] | null {
    const parts = raw.split(',').map((piece) => Number(piece.trim()));
    if (parts.length === 0 || parts.some((n) => !Number.isInteger(n) || n < 1)) return null;
    return parts;
  }

  function save(): void {
    let ending: StructureEdits['ending'] = null;
    if (role !== 'none') {
      const numbers = parseNumbers(numbersInput);
      if (numbers === null) {
        numbersError = 'Pass numbers like 1 or 1, 2';
        return;
      }
      ending = { numbers, role };
    }
    numbersError = null;
    const nav: NavKind[] = [
      ...(sign === 'segno' || sign === 'both' ? (['segno'] as const) : []),
      ...(sign === 'coda' || sign === 'both' ? (['coda'] as const) : []),
      ...(jump === '' ? [] : [jump]),
    ];
    onsave({ letter: letter.trim(), name: name.trim(), startBarline: start, endBarline: end, ending, lineBreak, nav });
  }
</script>

<div class="structure">
  <div class="s-head">
    <span class="s-kind"><b>Bar {bar.barNumber}</b>{bar.isPickup ? ' · pickup' : ''}</span>
    <span class="s-addr">{bar.addr}</span>
  </div>

  {#if conflict}
    <div class="conflict">
      <span class="headline">This chart changed elsewhere.</span>
      <span class="body">
        Someone — or another tab — saved a newer version while this was open. Your edit here was
        never sent. Reload to see the current chart, then try it again.
      </span>
      <button type="button" class="btn-reload" onclick={onreload}>Reload chart</button>
    </div>
  {:else}
    <div class="field">
      <span class="field-head"><span class="field-label">Section letter and name</span><InfoTip label="What this does"><p>Type a letter to begin a section here — it forces a line break and prints as a rehearsal mark. Clear both to remove it.</p></InfoTip></span>
      <div class="field-row">
        <input
          class="txt letter"
          aria-label="Rehearsal letter"
          placeholder="—"
          value={letter}
          oninput={(event) => (letter = (event.currentTarget as HTMLInputElement).value)}
          onchange={save}
        />
        <input
          class="txt grow"
          aria-label="Section name"
          placeholder="Section name (optional)"
          value={name}
          oninput={(event) => (name = (event.currentTarget as HTMLInputElement).value)}
          onchange={save}
        />
      </div>
      {#if bar.isPickup}
        <p class="note">The pickup sits outside the four-bar grid, so a section here prints a mark but breaks no line.</p>
      {/if}
    </div>

    <div class="field">
      <span class="field-head"><span class="field-label">Line break</span><InfoTip label="What this does"><p><b>Ends the line</b> breaks the line after this bar, even short of the grid. <b>Stays on line</b> lets a bar that begins a section share the previous line instead of starting a new one — it needs a rehearsal letter or name above.</p></InfoTip></span>
      <SegmentedControl
        label="Line break"
        options={BREAK_OPTIONS.map((o) => o.value)}
        value={lineBreak}
        display={(o) => BREAK_OPTIONS.find((x) => x.value === o)?.label ?? String(o)}
        fill
        onselect={(chosen) => { lineBreak = chosen; save(); }}
      />
    </div>

    <div class="field">
      <span class="field-label">Start of bar</span>
      <SegmentedControl
        label="Opening barline"
        options={START_OPTIONS.map((o) => o.value)}
        value={start}
        display={startDisplay}
        fill
        onselect={(chosen) => { start = chosen; save(); }}
      />
    </div>

    <div class="field">
      <span class="field-head"><span class="field-label">End of bar</span><InfoTip label="What this does"><p>A <b>Repeat</b> close pairs with a <b>Repeat</b> open earlier — set both to bracket a repeated span.</p></InfoTip></span>
      <SegmentedControl
        label="Closing barline"
        options={END_OPTIONS.map((o) => o.value)}
        value={end}
        display={endDisplay}
        fill
        onselect={(chosen) => { end = chosen; save(); }}
      />
    </div>

    <div class="field">
      <span class="field-head"><span class="field-label">1st / 2nd ending</span><InfoTip label="What this does"><p><b>1 bar</b> opens and closes on this bar; <b>Start</b> / <b>Mid</b> / <b>End</b> span several. Numbers <code>1</code> or <code>1, 2</code>.</p></InfoTip></span>
      <SegmentedControl
        label="Ending role"
        options={ROLE_OPTIONS.map((o) => o.value)}
        value={role}
        display={roleDisplay}
        fill
        onselect={(chosen) => { role = chosen; save(); }}
      />
      {#if role !== 'none'}
        <div class="field-row ending-numbers">
          <span class="mini-label">Pass</span>
          <input
            class="txt grow"
            aria-label="Ending pass numbers"
            value={numbersInput}
            oninput={(event) => (numbersInput = (event.currentTarget as HTMLInputElement).value)}
            onchange={save}
          />
        </div>
        {#if numbersError !== null}
          <p class="field-error">{numbersError}</p>
        {/if}
      {/if}
    </div>

    <details class="more">
      <summary>More</summary>
      <div class="more-body">
    <div class="field">
      <span class="field-head"><span class="field-label">Navigation</span><InfoTip label="What this does"><p>A <b>sign</b> sits above the start of this bar; a <b>jump</b> (<i>To Coda</i>, <i>Fine</i>, <i>D.S. al Coda</i>) at its end. Navigation only: nothing plays or repeats from them (<code>nav set</code>).</p></InfoTip></span>
      <SegmentedControl
        label="Segno or coda sign"
        options={SIGN_OPTIONS.map((o) => o.value)}
        value={sign}
        display={(o) => SIGN_OPTIONS.find((x) => x.value === o)?.label ?? String(o)}
        fill
        onselect={(chosen) => { sign = chosen; save(); }}
      />
      <div class="field-row">
        <span class="mini-label">Jump</span>
        <select
          class="txt grow"
          aria-label="Jump text"
          value={jump}
          onchange={(event) => { jump = (event.currentTarget as HTMLSelectElement).value as NavKind | ''; save(); }}
        >
          <option value="">None</option>
          {#each JUMP_KINDS as kind (kind)}
            <option value={kind}>{NAV_TEXT[kind]}</option>
          {/each}
        </select>
      </div>
    </div>

    {#if error !== null}
      <p class="field-error">{error}</p>
    {/if}

    <div class="field">
      <span class="field-head"><span class="field-label">Text directions</span><InfoTip label="What this does"><p>Optional: a dashed line after the text, closing with a hook at the end of that bar.</p><p>Printed above the staff at that beat. Adding at a beat that has one replaces it.</p></InfoTip></span>
      {#each bar.texts as direction (direction.id)}
        <div class="field-row">
          <span class="mini-label">beat {direction.beat}</span>
          <span class="grow dir-text">{direction.text}{direction.until === null ? '' : ` - - -| bar ${direction.until}`}</span>
          <button
            type="button"
            class="btn btn-cancel"
            aria-label={`Remove direction ${direction.text}`}
            disabled={saving}
            onclick={() => onrmtext(direction.id)}>Remove</button>
        </div>
      {/each}
      <div class="field-row">
        <input
          class="txt letter"
          aria-label="Direction beat"
          inputmode="decimal"
          value={textBeat}
          oninput={(event) => (textBeat = (event.currentTarget as HTMLInputElement).value)}
        />
        <input
          class="txt grow"
          aria-label="Direction text"
          placeholder="(unis.), solo on form, Swing…"
          value={textInput}
          oninput={(event) => (textInput = (event.currentTarget as HTMLInputElement).value)}
        />
        <button
          type="button"
          class="btn btn-cancel"
          disabled={saving || textInput.trim() === '' || !textBeatValid || !textUntilValid}
          onclick={() => {
            onsettext(Number(textBeat), textInput.trim(), textUntil.trim() === '' ? null : Number(textUntil));
            textInput = '';
            textUntil = '';
          }}>Add</button>
      </div>
      <div class="field-row">
        <input
          class="txt letter"
          aria-label="Dashed line ends at bar"
          inputmode="numeric"
          placeholder="bar"
          value={textUntil}
          oninput={(event) => (textUntil = (event.currentTarget as HTMLInputElement).value)}
        />
      </div>
    </div>

    <div class="field">
      <span class="field-head"><span class="field-label">Bars</span><InfoTip label="What this does"><p>Later bars renumber. Only an empty bar can be removed; undo brings either back.</p></InfoTip></span>
      <div class="field-row">
        <button type="button" class="btn btn-cancel" disabled={saving} onclick={onaddbar}>Add bar after</button>
        <button type="button" class="btn btn-cancel" disabled={saving} onclick={onrmbar}>Remove bar</button>
      </div>
    </div>

      </div>
    </details>

    <div class="actions">
      <button type="button" class="btn btn-cancel" onclick={ondeselect}>Done</button>
      {#if saving}<span class="saving" role="status">Saving…</span>{/if}
    </div>
  {/if}
</div>

<style>
  .structure {
    display: flex;
    flex-direction: column;
    gap: 13px;
  }

  .s-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  .s-kind {
    font-size: 12.5px;
    color: var(--ink);
  }
  .s-kind b {
    font-weight: 600;
  }
  .s-addr {
    font-family: var(--ui);
    font-size: 12px;
    color: var(--ink-faint);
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
    font-weight: 600;
  }
  .field-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .dir-text {
    font-size: 12.5px;
    overflow-wrap: anywhere;
  }
  .field-row .grow {
    flex: 1;
  }
  .ending-numbers .mini-label {
    font-size: 12px;
    color: var(--ink-faint);
  }

  .txt {
    font: inherit;
    font-size: 13px;
    color: var(--ink);
    background: var(--paper);
    border: 1px solid var(--rule);
    border-radius: 6px;
    padding: 6px 8px;
    width: 100%;
  }
  .txt:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
    border-color: var(--accent);
  }
  .txt.letter {
    max-width: 62px;
    text-align: center;
    font-weight: 600;
  }

  .note {
    margin: 2px 0 0;
    font-size: 11.5px;
    line-height: 1.5;
    color: var(--ink-faint);
  }

  .field-error {
    margin: 0;
    font-size: 11.5px;
    color: var(--flag);
  }

  .saving {
    align-self: center;
    font-size: 12px;
    color: var(--ink-3, #5a5a5a);
  }
  .actions {
    display: flex;
    gap: 8px;
    margin-top: 2px;
  }
  .btn {
    font: inherit;
    font-size: 12.5px;
    border-radius: 6px;
    padding: 6px 12px;
    cursor: pointer;
    border: 1px solid var(--rule);
  }
  .btn-cancel {
    background: transparent;
    color: var(--ink-soft);
  }
  .btn-cancel:hover {
    color: var(--ink);
    border-color: var(--ink-faint);
  }

  .conflict {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 11px;
    border: 1px solid var(--flag);
    border-radius: 7px;
    background: var(--flag-wash);
  }
  .conflict .headline {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink);
  }
  .conflict .body {
    font-size: 11.5px;
    line-height: 1.5;
    color: var(--ink-soft);
  }
  .btn-reload {
    align-self: flex-start;
    font: inherit;
    font-size: 12px;
    border-radius: 6px;
    padding: 5px 11px;
    cursor: pointer;
    border: 1px solid var(--flag);
    background: transparent;
    color: var(--flag);
  }
  .more > summary {
    cursor: pointer;
    list-style: none;
    font-size: 12px;
    color: var(--ink-soft);
    padding: 4px 0;
  }
  .more > summary::-webkit-details-marker {
    display: none;
  }
  .more > summary::before {
    content: '+ ';
  }
  .more[open] > summary::before {
    content: '− ';
  }
  .more-body {
    display: flex;
    flex-direction: column;
    gap: 13px;
    margin-top: 8px;
  }
</style>
