<script lang="ts" module>
  let moreWasOpen = false;
</script>

<script lang="ts">
  /**
   * The room below Export — V4c. What a click on the sheet resolves to, and the only place in
   * the browser an edit can start.
   *
   * **Pitch, duration and accidental. Nothing else.** SLICES.md's V4 step 3 names exactly those
   * three, and Q79 is why this stays there: `note.set`'s `tie` field has no control here on
   * purpose — inventing one is a later card's decision, not a convenience to reach for now.
   *
   * **A rest asks for only what applies to a rest.** It has no pitch and draws no accidental, so
   * this component takes a `kind`-narrowed `Selection` rather than one shape with fields that
   * would be meaningless half the time.
   *
   * **Save never decides what the server thinks the version is.** It calls `onsave` with the
   * edited fields; the caller (`ScoreView`) is the one that knows the score's `version` and the
   * one that owns the conflict recovery rule (ADR-0003): reload, never retry with the server's
   * number wearing a disguise.
   */
  import InfoTip from './InfoTip.svelte';
  import { ARTICULATIONS, DRUMS, DYNAMICS, MAX_VERSES, formatSyllable, NOTEHEAD_KINDS, isDrumId, parsePitch } from '@sibei/model';
  import type { AccidentalDisplay, Articulation, Dots, Dynamic, Lyric, DrumId, Duration, Id, NoteValue, NoteheadKind, Spanner, TieRole } from '@sibei/model';
  import { untrack } from 'svelte';
  import SegmentedControl from './SegmentedControl.svelte';
  import { thirdFrom } from '../lib/staff-edits.js';

  export interface NoteSelection {
    kind: 'note';
    id: Id;
    pitch: string;
    duration: Duration;
    accidental: AccidentalDisplay;
    tie: TieRole;
    /** Whether this note's spelling is pinned against transposition (ADR-0017). V6e. */
    spellingPinned: boolean;
    /** Whether a fermata sits over this note (SIB2-183). */
    fermata: boolean;
    /** The dynamic marking at this note (SIB2-274), when it has one. */
    dynamic?: Dynamic;
    /** The lyric syllables under this note, one per verse (SIB2-273). */
    lyrics?: readonly Lyric[];
    /** Staccato, accent and marcato marks on this note (SIB2-179). */
    articulations: readonly Articulation[];
    /** The drum this note strikes, on a percussion staff (slice 6): it is then picked, not typed as a pitch. */
    drum?: DrumId;
    /** A notehead other than the drum's own. */
    head?: NoteheadKind;
    /** The grace notes before this note (SIB2-185), each removable. */
    graces: readonly { id: Id; pitch: string; value: 8 | 16 | 32; slashed: boolean }[];
    /** Every pitch of the chord this note is, low to high (SIB2-243); a lone note has one. */
    tones: readonly { id: Id; pitch: string; tie: TieRole; accidental: AccidentalDisplay; spellingPinned: boolean }[];
  }

  export interface RestSelection {
    kind: 'rest';
    id: Id;
    duration: Duration;
    fermata: boolean;
    /** The dynamic marking at this rest (SIB2-274), when it has one. */
    dynamic?: Dynamic;
  }

  export type Selection = NoteSelection | RestSelection;

  /** The tuplet the selected item sits in, if any (SIB2-166), read from the stored score. */
  export interface TupletInfo {
    actual: number;
    normal: number;
  }

  export interface NoteEdits {
    /** Absent for a drum note, whose place is its drum's (slice 6). */
    pitch?: string;
    drum?: DrumId;
    /** `null` returns to the drum's own head. */
    head?: NoteheadKind | null;
    duration: Duration;
    accidental: AccidentalDisplay;
    spellingPinned: boolean;
    articulations: Articulation[];
  }

  export interface RestEdits {
    duration: Duration;
  }

  interface Props {
    selection: Selection;
    /** Which staff and voice the object is in, for a chart with more than one of either. Absent for a lead sheet. */
    lane?: string | null;
    /** True once a save on this selection came back 409: the server moved on without this edit. */
    conflict: boolean;
    saving: boolean;
    /** A validation message this component could not resolve on its own — an unparseable pitch. */
    error: string | null;
    /** Set when a second note is shift-clicked beside this one: the slur Add slur would make (SIB2-168). */
    pendingSlur?: { with: Id } | null;
    /** The slurs that begin or end on this note, each removable. */
    slurs?: readonly Spanner[];
    onfermata?: (on: boolean) => void;
    /** Set or clear the dynamic at the selected note or rest (SIB2-274); null clears it. Applies at once. */
    ondynamic?: (value: Dynamic | null) => void;
    /** Hairpins (SIB2-274) covering this note, and the controls that add one over the two selected notes. */
    hairpins?: readonly Spanner[];
    onhairpin?: (shape: 'crescendo' | 'diminuendo') => void;
    /** Lyrics (SIB2-273): one syllable of one verse, and removing it; both apply at once. */
    onlyric?: (change: { verse: number; text: string; extend: boolean }) => void;
    onrmlyric?: (verse: number) => void;
    /** A whole verse over a bar range, distributed onto the notes (`lyrics.set`); the bar the note is in, and the last bar. */
    onlyrics?: (range: { first: number; last: number; verse: number; text: string }) => void;
    lyricBars?: { bar: number; last: number } | null;
    onrmhairpin?: (id: Id) => void;
    onslur?: (placement: 'auto' | 'above' | 'below') => void;
    onrmslur?: (id: Id) => void;
    /** Ottava lines (SIB2-184) covering this note, and the controls that add one over the two selected notes. */
    ottavas?: readonly Spanner[];
    onottava?: (shift: 'up' | 'down') => void;
    onrmottava?: (id: Id) => void;
    /** Grace notes (SIB2-185): add one before this note, or remove one by its id. Both apply at once. */
    ongraceadd?: (grace: { pitch: string; value: 8 | 16 | 32; slashed: boolean }) => void;
    /** Stacked chords (SIB2-243): the head the click landed on, adding a pitch to the chord, removing one by its pitch. */
    selectedTone?: Id | null;
    ontoneadd?: (pitch: string) => void;
    ontonerm?: (pitch: string) => void;
    /** One pitch's own tie, accidental or spelling pin (SIB2-252), applied at once like the slur controls. */
    /** The other staves a note can be re-homed on, and the move itself (SIB2-244); absent on a one-staff chart. */
    moveTargets?: readonly { to: string; label: string }[];
    onmove?: (to: string) => void;
    ontoneset?: (pitch: string, change: { tie?: TieRole; accidental?: AccidentalDisplay; spellingPinned?: boolean }) => void;
    ongracerm?: (id: Id) => void;
    onsave: (edits: NoteEdits | RestEdits) => void;
    /** The tuplet holding this item, or null. */
    tuplet?: TupletInfo | null;
    /** Bracket `count` items from this one as `actual` in the time of `normal` (`tuplet.set`). */
    onsettuplet?: (actual: number, normal: number, count: number) => void;
    /** Take the bracket off (`tuplet.rm`). */
    onremovetuplet?: () => void;
    ondeselect: () => void;
    onreload: () => void;
  }

  const {
    selection,
    lane = null,
    conflict,
    saving,
    error,
    pendingSlur = null,
    slurs = [],
    onfermata,
    ondynamic,
    hairpins = [],
    onhairpin,
    onlyric,
    onrmlyric,
    onlyrics,
    lyricBars = null,
    onrmhairpin,
    onslur,
    onrmslur,
    ottavas = [],
    onottava,
    onrmottava,
    ongraceadd,
    ongracerm,
    selectedTone = null,
    ontoneadd,
    ontonerm,
    ontoneset,
    moveTargets = [],
    onmove,
    onsave,
    tuplet = null,
    onsettuplet,
    onremovetuplet,
    ondeselect,
    onreload,
  }: Props = $props();

  // The ratios a lead sheet uses; the CLI takes any `--notes`/`--in`.
  const TUPLET_PRESETS: readonly { label: string; actual: number; normal: number }[] = [
    { label: 'Triplet 3:2', actual: 3, normal: 2 },
    { label: 'Duplet 2:3', actual: 2, normal: 3 },
    { label: 'Quintuplet 5:4', actual: 5, normal: 4 },
    { label: 'Sextuplet 6:4', actual: 6, normal: 4 },
    { label: 'Septuplet 7:4', actual: 7, normal: 4 },
  ];
  let presetIndex = $state(0);
  let tupletCount = $state(3);
  const preset = $derived(TUPLET_PRESETS[presetIndex] ?? TUPLET_PRESETS[0]!);

  function pickPreset(index: number): void {
    presetIndex = index;
    tupletCount = TUPLET_PRESETS[index]?.actual ?? 3;
  }

  // The grace note being composed (SIB2-185): a pitch, a flag value and whether it is slashed.
  // The lyric field (SIB2-273): which verse is shown, and what has been typed but not saved. A different note or verse
  // starts again from what is stored.
  let lyricVerse = $state(1);
  let lyricDraft = $state<string | null>(null);
  let lyricExtend = $state<boolean | null>(null);
  let bulkVerse = $state(1);
  let bulkText = $state('');
  let bulkFirst = $state<string | null>(null);
  let bulkLast = $state<string | null>(null);
  $effect(() => {
    void selection.id;
    void lyricVerse;
    lyricDraft = null;
    lyricExtend = null;
  });
  const lyricNow = $derived(selection.kind === 'note' ? selection.lyrics?.find((lyric) => lyric.verse === lyricVerse) : undefined);
  const lyricShown = $derived(lyricDraft ?? (lyricNow === undefined ? '' : formatSyllable(lyricNow)));
  const lyricExtends = $derived(lyricExtend ?? lyricNow?.extend === true);
  let gracePitch = $state('');
  let graceValue = $state<8 | 16 | 32>(8);
  let graceSlashed = $state(true);
  let graceError = $state<string | null>(null);

  function addGrace(): void {
    try {
      parsePitch(gracePitch);
    } catch {
      graceError = `${JSON.stringify(gracePitch)} is not a pitch — try Eb4, F#5, or C4`;
      return;
    }
    graceError = null;
    ongraceadd?.({ pitch: gracePitch, value: graceValue, slashed: graceSlashed });
    gracePitch = '';
  }

  // The pitch being added to the chord (SIB2-243), and what is wrong with it.
  let tonePitch = $state('');
  let toneError = $state<string | null>(null);

  function addTone(pitch: string): void {
    try {
      parsePitch(pitch);
    } catch {
      toneError = `${JSON.stringify(pitch)} is not a pitch — try Eb4, F#5, or C4`;
      return;
    }
    toneError = null;
    ontoneadd?.(pitch);
    tonePitch = '';
  }

  // The head the click landed on, when it is one of several (SIB2-252). A lone note has no such section.
  const chosenTone = $derived(
    selection.kind === 'note' && selection.tones.length > 1 ? selection.tones.find((tone) => tone.id === selectedTone) : undefined,
  );
  // Which staff the move button sends to: the one picked, else the first other staff.
  let moveToPick = $state<string | null>(null);
  const moveTo = $derived(moveToPick ?? moveTargets[0]?.to ?? '');
  const TIES: readonly TieRole[] = ['none', 'start', 'stop', 'both'];

  const NOTE_VALUES: readonly NoteValue[] = [1, 2, 4, 8, 16, 32];
  const DOT_COUNTS: readonly Dots[] = [0, 1, 2];
  const ACCIDENTALS: readonly AccidentalDisplay[] = ['auto', 'show', 'hide', 'parens'];

  // Seeded from the selection once: `ScoreView` mounts a fresh `Inspector` per selection (keyed
  // on its id), so these never need to notice a *different* item arriving — only edits to this
  // one. `untrack` says so explicitly, rather than leaving it looking like a bug that never
  // reacts to a `selection` no caller ever actually replaces in place.
  let pitchInput = $state(untrack(() => (selection.kind === 'note' ? selection.pitch : '')));
  let value = $state<NoteValue>(untrack(() => selection.duration.value));
  let dots = $state<Dots>(untrack(() => selection.duration.dots));
  let accidental = $state<AccidentalDisplay>(
    untrack(() => (selection.kind === 'note' ? selection.accidental : 'auto')),
  );
  let spellingPinned = $state(untrack(() => (selection.kind === 'note' ? selection.spellingPinned : false)));
  let marks = $state<Articulation[]>(untrack(() => (selection.kind === 'note' ? [...selection.articulations] : [])));
  let pitchError = $state<string | null>(null);
  // A drum note (slice 6): its drum and head, picked rather than typed.
  let drumPick = $state<DrumId>(untrack(() => (selection.kind === 'note' && selection.drum !== undefined ? selection.drum : 'snare')));
  let headPick = $state<'default' | NoteheadKind>(untrack(() => (selection.kind === 'note' && selection.head !== undefined ? selection.head : 'default')));
  const isDrum = $derived(selection.kind === 'note' && selection.drum !== undefined);

  function toggleMark(mark: Articulation): void {
    marks = marks.includes(mark) ? marks.filter((m) => m !== mark) : ARTICULATIONS.filter((m) => m === mark || marks.includes(m));
  }
  let slurPlacement = $state<'auto' | 'above' | 'below'>('auto');

  const tieHint = $derived(selection.kind === 'note' ? hintFor(selection.tie) : null);

  function hintFor(tie: TieRole): string | null {
    const carries = 'the tie carries over, whichever pitch or duration this becomes.';
    if (tie === 'start') return `Tied to the note after it — ${carries}`;
    if (tie === 'stop') return `Tied to the note before it — ${carries}`;
    if (tie === 'both') return `Tied to the notes before and after it — ${carries}`;
    return null;
  }

  // The long tail sits behind More, and stays as the person left it from note to note (SIB2-329).
  let moreOpen = $state(moreWasOpen);
  $effect(() => {
    moreWasOpen = moreOpen;
  });

  function save(): void {
    const duration: Duration = { value, dots };
    if (selection.kind === 'rest') {
      onsave({ duration });
      return;
    }
    if (isDrum) {
      onsave({ drum: drumPick, head: headPick === 'default' ? null : headPick, duration, accidental, spellingPinned, articulations: marks });
      return;
    }
    try {
      parsePitch(pitchInput);
    } catch {
      pitchError = `${JSON.stringify(pitchInput)} is not a pitch — try Eb4, F#5, or C4`;
      return;
    }
    pitchError = null;
    onsave({ pitch: pitchInput, duration, accidental, spellingPinned, articulations: marks });
  }
</script>

<div class="inspector">
  <div class="inspector-head">
    <span class="inspector-kind"><b>{selection.kind === 'note' ? 'Note' : 'Rest'}</b> selected</span>
    <span class="inspector-addr">{selection.id}{lane ? ` · ${lane}` : ''}</span>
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
    {#if selection.kind === 'note' && isDrum}
      <div class="field">
        <span class="field-label">Drum</span>
        <select
          class="pitch-input"
          aria-label="Drum"
          value={drumPick}
          onchange={(event) => {
            const chosen = (event.currentTarget as HTMLSelectElement).value;
            if (isDrumId(chosen)) drumPick = chosen;
            save();
          }}
        >
          {#each DRUMS as drum (drum.id)}
            <option value={drum.id}>{drum.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <span class="field-label">Notehead</span>
        <SegmentedControl
          label="Notehead"
          options={['default', ...NOTEHEAD_KINDS] as const}
          value={headPick}
          display={(option) => (option === 'circle-x' ? 'Circle-x' : option.charAt(0).toUpperCase() + option.slice(1))}
          onselect={(chosen) => {
            headPick = chosen;
            save();
          }}
        />
      </div>
    {:else if selection.kind === 'note'}
      <div class="field">
        <span class="field-label">Pitch</span>
        <input
          class="pitch-input"
          aria-label="Pitch"
          value={pitchInput}
          oninput={(event) => (pitchInput = (event.currentTarget as HTMLInputElement).value)}
          onchange={save}
        />
        {#if pitchError !== null}
          <p class="field-error">{pitchError}</p>
        {/if}
      </div>
    {/if}

    <div class="field">
      <span class="field-label">Duration</span>
      <SegmentedControl
        label={selection.kind === 'note' ? 'Note value' : 'Rest value'}
        options={NOTE_VALUES}
        value={value}
        onselect={(chosen) => {
          value = chosen;
          save();
        }}
      />
      <div class="dots-row">
        <span class="field-label">Dots</span>
        <div class="dots" role="group" aria-label="Dots">
          {#each DOT_COUNTS as count (count)}
            <button
              type="button"
              aria-pressed={count === dots}
              onclick={() => {
                dots = count;
                save();
              }}
            >
              {count}
            </button>
          {/each}
        </div>
      </div>
    </div>

    {#if selection.kind === 'note'}
      <div class="field">
        <span class="field-label">Accidental</span>
        <SegmentedControl
          label="Accidental display"
          options={ACCIDENTALS}
          value={accidental}
          display={(option) => (option === 'parens' ? '(♯)' : option.charAt(0).toUpperCase() + option.slice(1))}
          onselect={(chosen) => {
            accidental = chosen;
            save();
          }}
        />
      </div>

      <div class="field">
        <span class="field-label">Articulation</span>
        <div class="dots" role="group" aria-label="Articulation">
          {#each ARTICULATIONS as mark (mark)}
            <button type="button" class="mark" aria-pressed={marks.includes(mark)} onclick={() => {
                toggleMark(mark);
                save();
              }}>
              {mark.charAt(0).toUpperCase() + mark.slice(1)}
            </button>
          {/each}
        </div>
      </div>

      <div class="pin-row">
<label class="pin">
        <input
          type="checkbox"
          checked={spellingPinned}
          onchange={(event) => {
            spellingPinned = (event.currentTarget as HTMLInputElement).checked;
            save();
          }}
        />
        <span class="pin-text">
          Pin spelling</span>
      </label>
<InfoTip label="What this does"><p>Keeps this spelling through a transpose. Off, the destination key decides it.</p></InfoTip>
</div>
    {/if}

    <details class="insp-more" bind:open={moreOpen}>
      <summary>More</summary>
      <div class="more-body">
    {#if ondynamic !== undefined}
      <div class="field">
        <span class="field-head"><span class="field-label">Dynamic</span><InfoTip label="What this does"><p>Drawn under the staff at this {selection.kind}. Applies at once (<code>dynamic set</code>).</p></InfoTip></span>
        <select
          class="pitch-input"
          aria-label="Dynamic"
          value={selection.dynamic ?? ''}
          disabled={saving}
          onchange={(event) => {
            const chosen = (event.currentTarget as HTMLSelectElement).value;
            ondynamic?.(chosen === '' ? null : (chosen as Dynamic));
          }}
        >
          <option value="">None</option>
          {#each DYNAMICS as mark (mark)}
            <option value={mark}>{mark}</option>
          {/each}
        </select>
      </div>
    {/if}

    <div class="pin-row">
<label class="pin">
      <input
        type="checkbox"
        checked={selection.fermata}
        disabled={saving}
        onchange={(event) => onfermata?.((event.currentTarget as HTMLInputElement).checked)}
      />
      <span class="pin-text">
        Fermata</span>
    </label>
<InfoTip label="What this does"><p>A hold sign over this {selection.kind}. Applies at once, like the slur controls.</p></InfoTip>
</div>

    {#if selection.kind === 'note'}
      <div class="field slur-field">
        <span class="field-head"><span class="field-label">Slur</span><InfoTip label="What this does"><p>Shift-click a second note to slur from one to the other.</p></InfoTip></span>
        {#if pendingSlur !== null}
          <p class="inspector-note">Slur this note to {pendingSlur.with}.</p>
          <SegmentedControl
            label="Slur placement"
            options={['auto', 'above', 'below'] as const}
            value={slurPlacement}
            display={(option) => option.charAt(0).toUpperCase() + option.slice(1)}
            onselect={(chosen) => (slurPlacement = chosen)}
          />
          <button type="button" class="btn btn-save" disabled={saving} onclick={() => onslur?.(slurPlacement)}>
            Add slur
          </button>
        {/if}
        {#each slurs as slur (slur.id)}
          <div class="slur-row">
            <span>{slur.id} · {slur.startId} to {slur.endId}</span>
            <button type="button" class="btn btn-cancel" disabled={saving} onclick={() => onrmslur?.(slur.id)}>
              Remove
            </button>
          </div>
        {/each}
      </div>

      {#if ontoneadd !== undefined && !isDrum && selection.kind === 'note'}
        <div class="field slur-field" role="group" aria-label="Chord notes">
          <span class="field-head"><span class="field-label">Chord pitches</span><InfoTip label="What this does"><p>Pitches struck together share one stem and one duration. Duration and marks above are the whole chord's.</p></InfoTip></span>
          {#each selection.tones as tone (tone.id)}
            <div class="slur-row" class:tone-selected={tone.id === selectedTone}>
              <span>{tone.pitch}</span>
              {#if selection.tones.length > 1}
                <button
                  type="button"
                  class="btn btn-cancel"
                  disabled={saving}
                  aria-label={`Remove ${tone.pitch} from the chord`}
                  onclick={() => ontonerm?.(tone.pitch)}
                >
                  Remove
                </button>
              {/if}
            </div>
          {/each}
          <div class="slur-row">
            <input
              class="grace-pitch"
              aria-label="Note to add to the chord"
              placeholder="G4"
              value={tonePitch}
              oninput={(event) => (tonePitch = (event.currentTarget as HTMLInputElement).value)}
            />
            <button type="button" class="btn btn-save" disabled={saving} onclick={() => addTone(tonePitch)}>Add pitch</button>
          </div>
          <div class="slur-row">
            <button
              type="button"
              class="btn btn-cancel"
              disabled={saving}
              onclick={() => addTone(thirdFrom(selection.tones[selection.tones.length - 1]!.pitch, 1))}
            >
              Add above
            </button>
            <button
              type="button"
              class="btn btn-cancel"
              disabled={saving}
              onclick={() => addTone(thirdFrom(selection.tones[0]!.pitch, -1))}
            >
              Add below
            </button>
          </div>
          {#if toneError !== null}
            <p class="field-error">{toneError}</p>
          {/if}
        </div>

        {#if chosenTone !== undefined && ontoneset !== undefined}
          <div class="field slur-field" role="group" aria-label="Chosen head">
            <span class="field-head"><span class="field-label">Chosen head: {chosenTone.pitch}</span><InfoTip label="What this does"><p>Applies at once to this one note of the chord, as the CLI's note set at its address.</p></InfoTip></span>
            <SegmentedControl
              label="Tie on the chosen head"
              options={TIES}
              value={chosenTone.tie}
              display={(option) => option.charAt(0).toUpperCase() + option.slice(1)}
              onselect={(chosen) => ontoneset(chosenTone.pitch, { tie: chosen })}
            />
            <SegmentedControl
              label="Sign on the chosen head"
              options={ACCIDENTALS}
              value={chosenTone.accidental}
              display={(option) => (option === 'parens' ? '(♯)' : option.charAt(0).toUpperCase() + option.slice(1))}
              onselect={(chosen) => ontoneset(chosenTone.pitch, { accidental: chosen })}
            />
            <div class="pin-row">
<label class="pin">
              <input
                type="checkbox"
                aria-label="Spelling lock on the chosen head"
                checked={chosenTone.spellingPinned}
                disabled={saving}
                onchange={(event) => ontoneset(chosenTone.pitch, { spellingPinned: (event.currentTarget as HTMLInputElement).checked })}
              />
              <span class="pin-text">
                Lock spelling</span>
            </label>
<InfoTip label="What this does"><p>Holds this one note's spelling through a transpose.</p></InfoTip>
</div>
          </div>
        {/if}
      {/if}

      {#if onmove !== undefined && moveTargets.length > 0 && !isDrum && selection.kind === 'note'}
        <div class="field slur-field" role="group" aria-label="Staff of this note">
          <span class="field-head"><span class="field-label">Staff</span><InfoTip label="What this does"><p>{chosenTone === undefined ? 'Re-homes this note' : `Re-homes the chosen head ${chosenTone.pitch} alone`} on another staff, same time and length. A chord that is only partly moved splits.</p></InfoTip></span>
          {#if moveTargets.length > 1}
            <select class="pitch-input" aria-label="Destination staff" value={moveTo} onchange={(event) => (moveToPick = (event.currentTarget as HTMLSelectElement).value)}>
              {#each moveTargets as target (target.to)}
                <option value={target.to}>{target.label}</option>
              {/each}
            </select>
          {/if}
          <button type="button" class="btn btn-cancel" disabled={saving} onclick={() => onmove?.(moveTo)}>
            Move to other staff
          </button>
        </div>
      {/if}

      {#if ongraceadd !== undefined}
        <div class="field slur-field" role="group" aria-label="Grace notes">
          <span class="field-head"><span class="field-label">Grace notes</span><InfoTip label="What this does"><p>Played just before this note and takes no time. Applies at once (<code>grace add</code>).</p></InfoTip></span>
          {#each selection.graces as grace (grace.id)}
            <div class="slur-row">
              <span>{grace.pitch} · {grace.value}{grace.slashed ? ' · slashed' : ''}</span>
              <button type="button" class="btn btn-cancel" disabled={saving} onclick={() => ongracerm?.(grace.id)}>
                Remove
              </button>
            </div>
          {/each}
          <div class="slur-row">
            <input
              class="grace-pitch"
              aria-label="Grace note name"
              placeholder="D5"
              value={gracePitch}
              oninput={(event) => (gracePitch = (event.currentTarget as HTMLInputElement).value)}
            />
            <select
              aria-label="Grace note length"
              value={graceValue}
              onchange={(event) => (graceValue = Number((event.currentTarget as HTMLSelectElement).value) as 8 | 16 | 32)}
            >
              <option value={8}>8th</option>
              <option value={16}>16th</option>
              <option value={32}>32nd</option>
            </select>
            <label class="grace-slash">
              <input
                type="checkbox"
                checked={graceSlashed}
                onchange={(event) => (graceSlashed = (event.currentTarget as HTMLInputElement).checked)}
              />
              Slashed
            </label>
          </div>
          <button type="button" class="btn btn-save" disabled={saving || gracePitch === ''} onclick={addGrace}>
            Add grace note
          </button>
          {#if graceError !== null}<p class="inspector-note" role="alert">{graceError}</p>{/if}
        </div>
      {/if}

      <div class="field slur-field">
        <span class="field-head"><span class="field-label">Ottava</span><InfoTip label="What this does"><p>Shift-click a second note to put an 8va or 8vb line over the run.</p></InfoTip></span>
        {#if pendingSlur !== null}
          <p class="inspector-note">Put an 8va or 8vb line over the notes from this one to {pendingSlur.with}.</p>
          <div class="slur-row">
            <button type="button" class="btn btn-save" disabled={saving} onclick={() => onottava?.('up')}>8va</button>
            <button type="button" class="btn btn-save" disabled={saving} onclick={() => onottava?.('down')}>8vb</button>
          </div>
        {/if}
        {#each ottavas as line (line.id)}
          <div class="slur-row">
            <span>{line.id} · {line.octaveShift === 'down' ? '8vb' : '8va'}</span>
            <button type="button" class="btn btn-cancel" disabled={saving} onclick={() => onrmottava?.(line.id)}>
              Remove
            </button>
          </div>
        {/each}
      </div>

      {#if onhairpin !== undefined}
        <div class="field slur-field">
          <span class="field-head"><span class="field-label">Hairpin</span><InfoTip label="What this does"><p>Shift-click a second note to put a crescendo or diminuendo wedge under the run.</p></InfoTip></span>
          {#if pendingSlur !== null}
            <p class="inspector-note">Put a crescendo or diminuendo wedge under the notes from this one to {pendingSlur.with}.</p>
            <div class="slur-row">
              <button type="button" class="btn btn-save" disabled={saving} onclick={() => onhairpin?.('crescendo')}>Crescendo</button>
              <button type="button" class="btn btn-save" disabled={saving} onclick={() => onhairpin?.('diminuendo')}>Diminuendo</button>
            </div>
          {/if}
          {#each hairpins as line (line.id)}
            <div class="slur-row">
              <span>{line.id} · {line.hairpin === 'diminuendo' ? 'dim.' : 'cresc.'}</span>
              <button type="button" class="btn btn-cancel" disabled={saving} onclick={() => onrmhairpin?.(line.id)}>
                Remove
              </button>
            </div>
          {/each}
        </div>
      {/if}

      {#if onlyric !== undefined}
        <div class="field slur-field">
          <span class="field-head"><span class="field-label">Lyric</span><InfoTip label="What this does"><p>A trailing hyphen (<code>hel-</code>) continues the word, a leading one (<code>-lo</code>) ends it. Applies at once (<code>lyric set</code>).</p></InfoTip></span>
          <div class="slur-row">
            <select
              class="pitch-input"
              aria-label="Lyric verse"
              value={lyricVerse}
              onchange={(event) => (lyricVerse = Number((event.currentTarget as HTMLSelectElement).value))}
            >
              {#each Array.from({ length: MAX_VERSES }, (_, at) => at + 1) as verse (verse)}
                <option value={verse}>Verse {verse}</option>
              {/each}
            </select>
            <input
              class="pitch-input"
              aria-label="Lyric syllable"
              placeholder="la, hel-, -lo"
              value={lyricShown}
              oninput={(event) => (lyricDraft = (event.currentTarget as HTMLInputElement).value)}
            />
          </div>
          <div class="pin-row">
<label class="pin">
            <input
              type="checkbox"
              checked={lyricExtends}
              onchange={(event) => (lyricExtend = (event.currentTarget as HTMLInputElement).checked)}
            />
            <span class="pin-text">Extender line</span>
          </label>
<InfoTip label="What this does"><p>Holds the syllable over the notes that follow, up to the verse's next syllable.</p></InfoTip>
</div>
          <div class="slur-row">
            <button
              type="button"
              class="btn btn-save"
              disabled={saving || lyricShown.trim() === ''}
              onclick={() => onlyric?.({ verse: lyricVerse, text: lyricShown.trim(), extend: lyricExtends })}
            >
              Set syllable
            </button>
            {#if lyricNow !== undefined}
              <button type="button" class="btn btn-cancel" disabled={saving} onclick={() => onrmlyric?.(lyricVerse)}>Remove</button>
            {/if}
          </div>
        </div>
      {/if}

      {#if onlyrics !== undefined && lyricBars !== null}
        <div class="field slur-field">
          <span class="field-head"><span class="field-label">Verse over bars</span><InfoTip label="What this does"><p>Spreads the text over the notes of these bars (rests and tied notes are skipped) and replaces that verse there (<code>lyrics set</code>).</p></InfoTip></span>
          <div class="slur-row">
            <input
              class="pitch-input"
              aria-label="First bar"
              inputmode="numeric"
              value={bulkFirst ?? String(lyricBars.bar)}
              oninput={(event) => (bulkFirst = (event.currentTarget as HTMLInputElement).value)}
            />
            <span>to</span>
            <input
              class="pitch-input"
              aria-label="Last bar"
              inputmode="numeric"
              value={bulkLast ?? String(lyricBars.last)}
              oninput={(event) => (bulkLast = (event.currentTarget as HTMLInputElement).value)}
            />
            <select
              class="pitch-input"
              aria-label="Verse"
              value={bulkVerse}
              onchange={(event) => (bulkVerse = Number((event.currentTarget as HTMLSelectElement).value))}
            >
              {#each Array.from({ length: MAX_VERSES }, (_, at) => at + 1) as verse (verse)}
                <option value={verse}>Verse {verse}</option>
              {/each}
            </select>
          </div>
          <textarea
            class="pitch-input"
            aria-label="Verse text"
            rows="3"
            placeholder="Words by spaces, syl-la-bles by hyphens, _ for a held note"
            value={bulkText}
            oninput={(event) => (bulkText = (event.currentTarget as HTMLTextAreaElement).value)}
          ></textarea>
          <button
            type="button"
            class="btn btn-save"
            disabled={saving || bulkText.trim() === ''}
            onclick={() =>
              onlyrics?.({
                first: Number(bulkFirst ?? lyricBars.bar),
                last: Number(bulkLast ?? lyricBars.last),
                verse: bulkVerse,
                text: bulkText,
              })}
          >
            Set verse
          </button>
        </div>
      {/if}
    {/if}

    {#if onsettuplet !== undefined}
      <div class="field tuplet" role="group" aria-label="Tuplet">
        <span class="field-label">Tuplet</span>
        {#if tuplet !== null}
          <p class="inspector-note">
            In a {tuplet.actual}:{tuplet.normal} tuplet.
          </p>
          <button type="button" class="btn btn-cancel" disabled={saving} onclick={onremovetuplet}>
            Remove tuplet
          </button>
        {:else}
          <select
            class="tuplet-ratio"
            aria-label="Tuplet ratio"
            value={presetIndex}
            onchange={(event) => pickPreset(Number((event.currentTarget as HTMLSelectElement).value))}
          >
            {#each TUPLET_PRESETS as option, index (option.label)}
              <option value={index}>{option.label}</option>
            {/each}
          </select>
          <label class="tuplet-count">
            <span class="field-head"><span class="field-label">Items</span><InfoTip label="What this does"><p>Brackets this item and the next ones as one tuplet; later items close up to follow.</p></InfoTip></span>
            <input
              type="number"
              min="1"
              max="32"
              aria-label="Items the tuplet spans"
              value={tupletCount}
              oninput={(event) => (tupletCount = Number((event.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <button
            type="button"
            class="btn btn-cancel"
            disabled={saving}
            onclick={() => onsettuplet?.(preset.actual, preset.normal, tupletCount)}
          >
            Bracket from here
          </button>
        {/if}
      </div>
    {/if}

      </div>
    </details>

    {#if tieHint !== null}
      <p class="inspector-note">{tieHint}</p>
    {/if}

    {#if error !== null}
      <p class="field-error">{error}</p>
    {/if}

    <div class="inspector-actions">
      <button type="button" class="btn btn-cancel" onclick={ondeselect}>Done</button>
      {#if saving}<span class="saving" role="status">Saving…</span>{/if}
    </div>
  {/if}
</div>

<style>
  .inspector {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .inspector-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  .inspector-kind {
    font-size: 12.5px;
    color: var(--ink);
  }
  .inspector-kind b {
    font-weight: 600;
  }
  .inspector-addr {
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
  }
  .field-error {
    font-size: 12px;
    color: var(--flag);
    margin: 0;
  }

  .pitch-input {
    background: var(--panel-2);
    border: 1px solid var(--rule);
    padding: 8px 10px;
    font-size: 14px;
    font-family: var(--ui);
    color: var(--ink);
    width: 100%;
  }
  .pitch-input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .dots-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .dots-row .field-label {
    margin: 0;
  }
  .dots {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .dots button {
    width: 26px;
    height: 26px;
    background: var(--panel);
    border: 1px solid var(--rule);
    cursor: pointer;
    color: var(--ink-soft);
    font-size: 12px;
  }
  .dots button[aria-pressed='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }

  .slur-field .btn {
    flex: none;
  }
  .slur-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--ink-soft);
  }
  .tone-selected {
    color: var(--ink);
    font-weight: 600;
  }
  .grace-pitch {
    width: 56px;
    font: inherit;
    font-size: 12px;
  }
  .grace-slash {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .slur-row .btn {
    flex: none;
    padding: 4px 8px;
  }

  .dots button.mark {
    width: auto;
    padding: 0 8px;
  }

  .inspector-actions {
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
  .btn-cancel {
    background: transparent;
    border-color: var(--rule);
    color: var(--ink-soft);
  }
  .btn-cancel:hover:not(:disabled) {
    border-color: var(--ink-faint);
    color: var(--ink);
  }

  .inspector-note {
    font-size: 12px;
    color: var(--ink-faint);
    line-height: 1.55;
    margin: 0;
  }

  /* The spelling pin (V6e, ADR-0017). A checkbox rather than a segmented control: it is a plain
     on/off, and the caption carries the meaning the two states cannot. */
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

  .tuplet-ratio,
  .tuplet-count input {
    background: var(--panel-2);
    border: 1px solid var(--rule);
    padding: 7px 9px;
    font-size: 13px;
    color: var(--ink);
  }
  .tuplet-count {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .tuplet-count input {
    width: 70px;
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
  .conflict .btn-reload:hover {
    filter: brightness(1.08);
  }
  .insp-more > summary {
    cursor: pointer;
    list-style: none;
    font-size: 12px;
    color: var(--ink-soft);
    padding: 4px 0;
  }
  .insp-more > summary::-webkit-details-marker {
    display: none;
  }
  .insp-more > summary::before {
    content: '+ ';
  }
  .insp-more[open] > summary::before {
    content: '− ';
  }
  .more-body {
    display: flex;
    flex-direction: column;
    gap: 14px;
    margin-top: 8px;
  }
  .saving {
    align-self: center;
    font-size: 12px;
    color: var(--ink-soft);
  }
</style>
