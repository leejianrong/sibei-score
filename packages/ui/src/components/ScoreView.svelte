<script lang="ts">
  /**
   * One chart: the rail, and the pages.
   *
   * The chart is fetched once from `GET /v1/scores/:id` and rendered in the browser through
   * `layout()` + `engravePage()` — **the same two packages the PDF goes through** (ADR-0014,
   * ADR-0015). Nothing here is a second opinion about the page.
   *
   * **The rail is not a sidebar of metadata; it is the half of the chart the engraving cannot
   * say.** The face and the paper change the sheet above *and* the export URL below, because
   * they are one render-time choice and not two settings (ADR-0030, Q38). And review state has
   * nowhere else to go: an under-filled bar and a correct one are the same ink, so the engraver
   * draws no flag, and if the chrome does not say it nobody ever finds out (ADR-0013).
   *
   * **Selection and the inspector are V4c.** A click on the sheet hit-tests against the exact
   * geometry the engraver drew from (`../lib/hit-test.js`), never a second opinion about where
   * anything sits. Saving submits an op to the same `/v1/scores/:id/ops` the CLI uses — there is
   * no second write path — and a stale write recovers by reloading, never by retrying with the
   * server's version (ADR-0003).
   */
  import { tick, untrack } from 'svelte';
  import { DEFAULT_MUSIC_FONT } from '@sibei/engrave';
  import type { MusicFontName } from '@sibei/engrave';
  import type { PageNumberFormat, PageNumberPosition, PageNumberSettings, Paper } from '@sibei/layout';
  import { displayTitle, formatKeySignature, formatPitch, pitchToMidi, projectScore, NEEDS_REVIEW, NO_SECTIONS_ADVISORY, reviewSummary } from '@sibei/model';
  import type { AccidentalDisplay, Id, KeySignature, Score, TieRole } from '@sibei/model';
  import { applyPartView, writtenPart } from '@sibei/music';
  import {
    ApiError,
    exportUrl,
    FONTS,
    FORMATS,
    getScore,
    INSTRUMENTS,
    NUMBER_FORMATS,
    NUMBER_POSITIONS,
    OfflineError,
    PAPERS,
    redoScore,
    submitOps,
    undoScore,
    groupScore,
  } from '../lib/api.js';
  import type { ExportFormat, ExportInstrument, MetaSetPayload, Operation } from '../lib/api.js';
  import { TARGET_KEYS, keyEquals } from '../lib/keys.js';
  import { SERVE_COMMAND } from '../lib/branding.js';
  import { watchScore } from '../lib/events.js';
  import { absoluteTime, displayKey, formatBarRanges, paperLabel } from '../lib/format.js';
  import { boxFor, findItem, hitMargin, hitTest, loadFont, pageItemBoxes } from '../lib/hit-test.js';
  import type { Point } from '../lib/hit-test.js';
  import { dragOps, dragWords, planDrag } from '../lib/drag.js';
  import type { DragPlan } from '../lib/drag.js';
  import { beatSlotAt, beatSlotFor, chordAt, pageChordBoxes } from '../lib/chord-hit.js';
  import type { ChordBox } from '../lib/chord-hit.js';
  import { barAt, barBoxFor, pageBarBoxes } from '../lib/bar-hit.js';
  import { playbackPlan } from '@sibei/music';
  import { canPlay, startPlayback } from '../lib/playback.js';
  import { SOUNDS, loadMix, mixFor, saveMix } from '../lib/mixer.js';
  import type { ChannelMix, Mix } from '../lib/mixer.js';
  import { listenToMidi } from '../lib/midi-input.js';
  import type { Player } from '../lib/playback.js';
  import { FIRST_LANE, clampLane, laneLabel, needsQualifier, notePinnedIn, qualifierOf, staffClef, tupletOf } from '../lib/lanes.js';
  import type { Lane } from '../lib/lanes.js';
  import { renderScorePages } from '../lib/render.js';
  import { hairpinOp, hairpinsOnNote, removeHairpinOp, ottavaOp, ottavasOnNote, removeOttavaOp, removeSlurOp, slurOp, slursOnNote } from '../lib/slur-edits.js';
  import type { SlurChoice } from '../lib/slur-edits.js';
  import Inspector from './Inspector.svelte';
  import type { NoteEdits, RestEdits, Selection } from './Inspector.svelte';
  import ChordInspector from './ChordInspector.svelte';
  import type { ChordSelection } from './ChordInspector.svelte';
  import StructureInspector from './StructureInspector.svelte';
  import StaffPanel from './StaffPanel.svelte';
  import PageSetupPanel from './PageSetupPanel.svelte';
  import NewItem from './NewItem.svelte';
  import { chordToneAddress, moveNoteOp, splitPointOf, newItemOp, seedPitchFor, voiceForKey } from '../lib/staff-edits.js';
  import type { NewItem as NewItemSpec } from '../lib/staff-edits.js';
  import { structureOps } from '../lib/structure-edits.js';
  import type { BarStructure, StructureEdits } from '../lib/structure-edits.js';
  import { allStaves, barByNumber, barViews, beatOfOnset, onsetOfBeat, sectionStartingAt } from '@sibei/model';
  import ConnectionBanner from './ConnectionBanner.svelte';
  import RailPanel from './RailPanel.svelte';
  import InfoTip from './InfoTip.svelte';
  import { CLI_BINARY } from '../lib/branding.js';
  import { barsLabel, quotePrompt } from '../lib/prompt.js';
  import type { QuotedBars } from '../lib/prompt.js';
  import SegmentedControl from './SegmentedControl.svelte';
  import SheetStack from './SheetStack.svelte';
  import SourcePane from './SourcePane.svelte';
  import { getScoreSource, getImport, reparseScore, resplitScore, REPARSE_ENGINES } from '../lib/api.js';
  import { hashOf } from '../lib/routing.js';
  import NoteInputPanel from './NoteInputPanel.svelte';
  import SelectionPanel from './SelectionPanel.svelte';
  import { countNotes, edgeItem, itemsBetween, itemsInBars, itemsInStaff, liveItems, neighbourItem, selectionBars, selectionOps, selectionSpan } from '../lib/selection.js';
  import { clipboard, clipSummary, clipText, parseClipText, pasteOp } from '../lib/clipboard.js';
  import { copyRange } from '@sibei/model';
  import type { Clip } from '@sibei/model';
  import type { ArrowStep, SelectionEdit } from '../lib/selection.js';
  import ShortcutsOverlay from './ShortcutsOverlay.svelte';
  import { chartActionFor } from '../lib/keymap.js';
  import type { ChartAction } from '../lib/keymap.js';
  import type { Command } from '../lib/commands.js';
  import { registerChartHost } from '../lib/palette-host.js';
  import { revealPanel, revealSelected } from '../lib/reveal.js';
  import { deletedWords, describeBar, describeChord, describeItem, describeMany } from '../lib/announce.js';
  import { GHOST_ID, actionForKey, caretAtItem, caretLabel, ghostScore, inputContext, startInput, stepInput } from '../lib/note-input.js';
  import type { InputAction, InputState } from '../lib/note-input.js';

  interface Props {
    id: string;
    /** The loaded chart's title, for the breadcrumb. `''` is untitled; `null` is not loaded. */
    onTitle: (title: string | null) => void;
    onReachable: (reachable: boolean) => void;
  }

  const { id, onTitle, onReachable }: Props = $props();

  /** A4 and `normal` are the API's defaults too, so the first render matches the default export. */
  const DEFAULT_PAPER: Paper = 'a4';

  /** 60% to 200%, in steps of 20. A document viewer's range, not a design tool's. */
  const ZOOM_MIN = 30; // a phone's fit goes this low (SIB2-340)
  const ZOOM_MAX = 200;
  const ZOOM_STEP = 20;
  /** The sheet's width at 100%. */
  const SHEET_WIDTH = 780;

  let score = $state<Score | null>(null);
  let version = $state(0);
  let updatedAt = $state('');
  let failure = $state<{ kind: 'offline' | 'missing' | 'error'; message: string } | null>(null);

  let paper = $state<Paper>(DEFAULT_PAPER);
  let font = $state<MusicFontName>(DEFAULT_MUSIC_FONT);
  // Page numbers (SIB2-171): a render-time choice like the paper, off by default. The position is
  // `none` or a corner/centre; the format and first-page flag only matter once one is chosen.
  let numberPosition = $state<PageNumberPosition | 'none'>('none');
  let numberFormat = $state<PageNumberFormat>('n');
  let numberFirst = $state(true);
  // Empty staves to fill the last page (SIB2-181): a render choice, off by default.
  let blankStaves = $state(false);
  // Each transposing part at its own written pitch (SIB2-239): off by default (a print is concert, ADR-0016).
  let written = $state(false);
  // Bar numbers at each system start (SIB2-191): drawn by default; a render choice like the paper.
  let barNumbers = $state(true);
  const pageNumbers = $derived<PageNumberSettings | null>(
    numberPosition === 'none' ? null : { position: numberPosition, format: numberFormat, first: numberFirst },
  );
  let zoom = $state(100);
  // Fit width (SIB2-331): by default the sheet is as wide as the stage allows, up to 100%, so a narrow window never clips it.
  // A manual zoom step turns it off; Fit turns it back on. The stage's own width is measured, never the sheet's text (ADR-0015).
  let fitting = $state(true);
  let stageWidth = $state(0);
  let railHidden = $state(false);
  let exportMenu = $state<HTMLDetailsElement | null>(null);
  // The Export menu closes on Escape and on a press outside it, like any menu (SIB2-340).
  $effect(() => {
    const menu = exportMenu;
    if (menu === null) return;
    const close = (event: Event): void => {
      if (!menu.open) return;
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !menu.contains(event.target as Node)) {
        menu.open = false;
        if (event instanceof KeyboardEvent) menu.querySelector('summary')?.focus();
      }
    };
    window.addEventListener('keydown', close);
    window.addEventListener('pointerdown', close);
    return () => {
      window.removeEventListener('keydown', close);
      window.removeEventListener('pointerdown', close);
    };
  });
  const STAGE_PAD = 68;
  const SHEET_GUTTER = 44;
  const fitZoom = $derived(
    stageWidth <= 0 ? 100 : Math.min(100, Math.max(ZOOM_MIN, Math.floor(((stageWidth - STAGE_PAD - SHEET_GUTTER) / SHEET_WIDTH) * 100))),
  );
  $effect(() => {
    if (fitting) zoom = fitZoom;
  });

  // The retained source scan, for the split-pane review (V14b, ADR-0019). A chart that came from an
  // import has one or more source pages kept forever and shown beside the engraved result; a
  // hand-authored or duplicated chart has none, and then this view is unchanged — no pane, no error.
  // `source` is null until the provenance is fetched and stays null for a scan-less chart; `showSource`
  // is the reader's toggle, defaulted on when a scan exists (side-by-side is the whole point of the
  // review, per ADR-0019) and flipped off to give the sheet the full width for editing.
  let source = $state<{ jobId: string; imageCount: number } | null>(null);
  let showSource = $state(false);
  const hasSource = $derived(source !== null && source.imageCount > 0);
  const splitView = $derived(hasSource && showSource);

  // Re-parse (V14e, ADR-0019): re-run OMR on this chart's retained scans into a NEW draft, so the
  // original chart and any corrections on it survive. Shown only for a source-bearing chart (`hasSource`,
  // the same gate the scan toggle uses). `reparseEngine` is the recogniser the user picks — the worker's
  // default until they choose one; `reparsing` guards the control and drives the progress label while the
  // job runs (recognition is minutes, ADR-0025); `reparseError` shows a failure in place rather than
  // navigating away.
  let reparseEngine = $state<string>('');
  let reparsing = $state(false);
  let reparseError = $state<string | null>(null);
  // A piano draft from NoteEvents (SIB2-244) has no scan but can be split between the hands again: a new draft at another pivot.
  let resplittable = $state(false);
  let resplitText = $state('');

  // The export format (V8e). PDF is the default and is what the sheet on screen is; MusicXML is a
  // codec at the edges (ADR-0004), so it does not change the sheet, only the file the rail downloads.
  let format = $state<ExportFormat>('pdf');
  // Which page an SVG export is (SIB2-277): the CLI writes one file per page, so the rail names the page it will download.
  let svgPage = $state(1);

  // The instrument part on view (V6e). `concert` is the stored score; a transposing instrument is a
  // render-time view (ADR-0016) — the sheet shows the written part and the same choice drives the
  // export URL, but the part is a preview only: it is not the concert truth, so editing is off while
  // one is shown (a click on the written B♭ Tenor pitch would otherwise submit it as concert).
  let instrument = $state<ExportInstrument>('concert');
  const hasTransposingPart = $derived(score !== null && score.parts.some((part) => part.transposition !== 0));
  // A saved part view (SIB2-314) on show: its name, or '' for none. It carries its own instrument and bars to a line, so
  // while one is chosen it stands in for `instrument`, and the same name drives the export URL.
  let activeView = $state('');
  const partViews = $derived(score?.meta.partViews ?? []);
  const view = $derived(partViews.find((candidate) => candidate.name === activeView) ?? null);
  const viewInstrument = $derived<ExportInstrument>(view === null ? instrument : ((view.instrument as ExportInstrument) ?? 'concert'));
  const editable = $derived(viewInstrument === 'concert' && !(written && hasTransposingPart));

  // The score actually rendered: the stored one for the concert view, its written part otherwise.
  // `writtenPart` is a pure transform (@sibei/music), the same one the server runs before an export,
  // so the sheet on screen and the exported part are the one render (ADR-0016).
  const renderScore = $derived.by(() =>
    score === null
      ? null
      : ghost !== null
        ? ghost
        : view !== null
        ? applyPartView(score, view, { ownParts: written && hasTransposingPart })
        : instrument === 'concert'
        ? written
          ? writtenPart(score, 'concert', { ownParts: true })
          : score
        : writtenPart(score, instrument),
  );

  // The transpose target (V6e). Seeded to the chart's current key and snapped back to it after every
  // change, so the picker always opens on "where the chart is now" and the button is a no-op until
  // the reader moves it somewhere else.
  let transposeIndex = $state(0);
  const currentKeyIndex = $derived(
    score === null ? -1 : TARGET_KEYS.findIndex((option) => keyEquals(option.key, score!.meta.key)),
  );
  $effect(() => {
    if (currentKeyIndex !== -1) transposeIndex = currentKeyIndex;
  });

  // The page footer (SIB2-172): a copyright or credit line in the bottom margin. A draft the reader edits
  // and saves as a `meta.set`; re-seeded from the chart after every change, like the transpose target.
  let footerDraft = $state('');
  let footerPagesDraft = $state<'first' | 'last' | 'all'>('all');
  $effect(() => {
    footerDraft = score?.meta.footer?.text ?? '';
    footerPagesDraft = score?.meta.footer?.pages ?? 'all';
  });
  const footerDirty = $derived(
    score !== null &&
      (footerDraft !== (score.meta.footer?.text ?? '') ||
        (footerDraft !== '' && footerPagesDraft !== (score.meta.footer?.pages ?? 'all'))),
  );

  // The title block (SIB2-178): title, composer and the style or tempo line. Drafts the reader edits and
  // saves as one `meta.set` of whichever fields changed; re-seeded from the chart after every change.
  let titleDraft = $state('');
  let composerDraft = $state('');
  let subtitleDraft = $state('');
  let arrangerDraft = $state('');
  let styleDraft = $state('');
  $effect(() => {
    titleDraft = score?.meta.title ?? '';
    composerDraft = score?.meta.composer ?? '';
    subtitleDraft = score?.meta.subtitle ?? '';
    arrangerDraft = score?.meta.arranger ?? '';
    styleDraft = score?.meta.style ?? '';
  });
  const titleBlockDirty = $derived(
    score !== null &&
      (titleDraft !== score.meta.title ||
        composerDraft !== score.meta.composer ||
        subtitleDraft.trim() !== (score.meta.subtitle ?? '') ||
        arrangerDraft.trim() !== (score.meta.arranger ?? '') ||
        styleDraft.trim() !== (score.meta.style ?? '')),
  );

  async function handleTitleBlockSave(): Promise<void> {
    if (score === null || !titleBlockDirty) return;
    const payload: MetaSetPayload = {};
    if (titleDraft !== score.meta.title) payload.title = titleDraft;
    if (composerDraft !== score.meta.composer) payload.composer = composerDraft;
    if (subtitleDraft.trim() !== (score.meta.subtitle ?? '')) payload.subtitle = subtitleDraft.trim() === '' ? null : subtitleDraft.trim();
    if (arrangerDraft.trim() !== (score.meta.arranger ?? '')) payload.arranger = arrangerDraft.trim() === '' ? null : arrangerDraft.trim();
    if (styleDraft.trim() !== (score.meta.style ?? '')) payload.style = styleDraft.trim() === '' ? null : styleDraft.trim();
    deselect();
    await runOps([{ type: 'meta.set', payload }]);
  }

  async function handleBarsPerSystem(count: number): Promise<void> {
    if (score === null || count === (score.meta.barsPerSystem ?? 4)) return;
    deselect();
    await runOps([{ type: 'meta.set', payload: { barsPerSystem: count === 4 ? null : count } }]);
  }

  async function handleLayout(kind: 'lead-sheet' | 'score'): Promise<void> {
    if (score === null || kind === (score.meta.layout ?? 'lead-sheet')) return;
    deselect();
    await runOps([{ type: 'meta.set', payload: { layout: kind === 'lead-sheet' ? null : kind } }]);
  }

  // Saving a part view (SIB2-314): the name and bars to a line typed here, with the instrument chosen above.
  let viewDraftName = $state('');
  let viewDraftBars = $state('');
  async function handleSavePartView(): Promise<void> {
    const name = viewDraftName.trim();
    if (score === null || name === '') return;
    const ok = await runOps([
      {
        type: 'partview.set',
        payload: { name, instrument, barsPerSystem: viewDraftBars === '' ? null : Number(viewDraftBars) },
      },
    ]);
    if (ok) {
      activeView = name;
      viewDraftName = '';
    }
  }
  async function handleRemovePartView(): Promise<void> {
    if (score === null || view === null) return;
    const name = view.name;
    if (await runOps([{ type: 'partview.rm', payload: { name } }])) activeView = '';
  }

  async function handleChordDiagrams(show: boolean): Promise<void> {
    if (score === null || show === (score.meta.chordDiagrams === true)) return;
    deselect();
    await runOps([{ type: 'meta.set', payload: { chordDiagrams: show ? true : null } }]);
  }

  async function handleInstrumentNames(show: boolean): Promise<void> {
    if (score === null || show === (score.meta.showInstrumentNames === true)) return;
    deselect();
    await runOps([{ type: 'meta.set', payload: { showInstrumentNames: show ? true : null } }]);
  }

  async function handleSignaturePolicy(policy: 'every' | 'first' | 'page'): Promise<void> {
    if (score === null || policy === (score.meta.signaturePolicy ?? 'every')) return;
    deselect();
    await runOps([{ type: 'meta.set', payload: { signaturePolicy: policy } }]);
  }

  async function handleFooterSave(): Promise<void> {
    if (score === null) return;
    deselect();
    await runOps([
      {
        type: 'meta.set',
        payload: footerDraft.trim() === '' ? { footer: null } : { footer: footerDraft, footerPages: footerPagesDraft },
      },
    ]);
  }

  // The tempo mark (SIB2-177): a beat unit and a number, saved as a `meta.set`, re-seeded from the chart.
  let tempoUnit = $state('4');
  let tempoBpm = $state('');
  $effect(() => {
    const tempo = score?.meta.tempo;
    tempoUnit = tempo === undefined ? '4' : `${tempo.unit.value}${tempo.unit.dots === 1 ? '.' : ''}`;
    tempoBpm = tempo === undefined ? '' : String(tempo.bpm);
  });
  async function handleTempoSave(): Promise<void> {
    if (score === null) return;
    deselect();
    await runOps([
      {
        type: 'meta.set',
        payload: {
          tempo: {
            unit: { value: Number(tempoUnit.replace('.', '')), dots: tempoUnit.endsWith('.') ? 1 : 0 },
            bpm: Number(tempoBpm),
          },
        },
      },
    ]);
  }
  async function handleTempoRemove(): Promise<void> {
    if (score === null) return;
    deselect();
    await runOps([{ type: 'meta.set', payload: { tempo: null } }]);
  }

  async function handleChordStyle(event: Event): Promise<void> {
    if (score === null) return;
    const chosen = (event.currentTarget as HTMLSelectElement).value as 'standard' | 'dash' | 'words' | 'real-book';
    deselect();
    await runOps([{ type: 'meta.set', payload: { chordStyle: chosen } }]);
  }

  // Selection (V4c). The id is the whole of it — everything the inspector shows is looked up
  // fresh from the current render each time, never cached at selection time, so a reload never
  // leaves it holding a stale copy of what it is inspecting.
  let selectedId = $state<Id | null>(null);
  /** The head of a stacked chord the click landed on (SIB2-243); null for a lone note or after a keyboard selection. */
  let selectedTone = $state<Id | null>(null);
  let selectedPage = $state<number | null>(null);
  // The second note of a slur (SIB2-168): shift-click beside the selected note. Like the selection it is
  // only an id and a page, its box and the slurs it would join looked up fresh from the render and model.
  let rangeId = $state<Id | null>(null);
  let rangePage = $state<number | null>(null);
  // The Selected region at the top of the rail (SIB2-263), kept so a selection can be scrolled into its own pane.
  let selectedPane = $state<HTMLElement | null>(null);
  // A new selection starts the inspector at its top, so the first control is the one in view (SIB2-263).
  $effect(() => {
    void selection;
    void chordSelection;
    void barStructure;
    if (selectedPane !== null) selectedPane.scrollTop = 0;
  });
  const selectionWords = $derived.by((): string => {
    if (score === null || !editable) return '';
    if (pickedIds.length > 1) return describeMany(pickedIds.length);
    if (located !== null) {
      const { item } = located;
      return describeItem({
        bar: located.barNumber,
        beat: item.beat,
        kind: item.kind,
        ...(item.kind === 'note' ? { pitch: formatPitch(item.pitch), extraTones: item.tones?.length ?? 0 } : {}),
        duration: item.duration,
        ...(multiLane ? { lane: laneLabel(score, { staff: located.staffIndex + 1, voice: located.voice }) } : {}),
      });
    }
    if (chordSel !== null) return describeChord(chordSel.barNumber, chordSel.beat, chordSel.mode === 'edit' ? chordSel.seedText : null);
    if (barSel !== null) return describeBar(barSel.barNumber);
    return '';
  });
  $effect(() => {
    if (selectionWords !== '' && noteInput === null) announce(selectionWords);
  });
  // Note input has no selection: the caret is what moves, so its place (and any refusal) is what is said.
  $effect(() => {
    if (noteInput === null) return;
    const where = untrack(() => (score === null ? '' : caretLabel(noteInput!.caret, score.meta.time)));
    announce(`Note input, ${where}${inputMessage === null ? '' : `. ${inputMessage}`}`);
  });
  // On a phone the rail is a bottom drawer (SIB2-267): shut until asked for, open by itself when something is
  // selected so its inspector is in view. On a wide window it is the rail it always was and this is unused.
  let railOpen = $state(false);
  $effect(() => {
    if ((selection !== null || chordSelection !== null || barStructure !== null) && window.matchMedia('(max-width: 900px)').matches) {
      railOpen = true;
    }
  });
  // Multi-selection (SIB2-278): ids added with ctrl/cmd-click, or by a bar range or select-all. Together with the
  // shift-click range above they make `pickedIds`; like everything else here it is ids, looked up fresh from the score.
  let extraIds = $state<Id[]>([]);
  let conflict = $state(false);
  let saving = $state(false);
  // Undo and Redo in the stage bar (SIB2-327). After a move the server says what is left (`canUndo`/`canRedo`); until
  // then Undo is inferred from the version (a chart past v1 has an edit to take back) and Redo is off, because any new
  // edit drops what was undone. `undoNote` names a folded burst ("9 notes") so the button says what one press reverses.
  let canUndoServer = $state<boolean | null>(null);
  let canRedoServer = $state(false);
  let undoNote = $state<string | null>(null);
  const undoEnabled = $derived(canUndoServer ?? version > 1);
  let saveError = $state<string | null>(null);
  // Connection loss (SIB2-266): the live stream is down, or a write got no answer. The banner is sticky under the
  // top bar, so it is in view whatever is scrolled; the failed batch is kept so Retry sends exactly it again.
  let streamUp = $state(true);
  let writeFailure = $state<{ message: string; retry: () => Promise<boolean> } | null>(null);
  let retrying = $state(false);

  /** A write that got no answer: say so where it is seen, put the controls back as stored, offer Retry. */
  function writeUnanswered(error: unknown, retry: () => Promise<boolean>): boolean {
    if (!(error instanceof OfflineError)) return false;
    onReachable(false);
    writeFailure = { message: 'The server did not answer, so your last change was not saved.', retry };
    // Drop the selection: the inspector's controls were showing the edit as if it had landed.
    deselect();
    return true;
  }

  async function retryWrite(): Promise<void> {
    if (writeFailure === null || retrying) return;
    retrying = true;
    try {
      await writeFailure.retry();
    } finally {
      retrying = false;
    }
  }

  // Chord selection (V5e) is separate from item selection — a chord is not an item — and the two
  // are mutually exclusive: selecting one clears the other. In edit mode the overlay is looked up
  // fresh by `chordId` on every render (like the note path), so paper/face changes and live updates
  // move it with the ink. In add mode there is no chord yet, so its target box is the beat slot the
  // click resolved to, carried until Save turns it into a real chord.
  /** Chord entry (SIB2-326): on, the chord field walks beat to beat; any deselect ends it. */
  let chordMode = $state(false);
  let chordSel = $state<{
    pageIndex: number;
    mode: 'add' | 'edit';
    chordId: Id | null;
    addr: string;
    barNumber: number;
    beat: number;
    seedText: string;
    box: { x: number; y: number; width: number; height: number };
  } | null>(null);

  // Bar selection (V7c) — a third, mutually-exclusive selection alongside items and chords. A bar is
  // not an item, so it is its own state; the id is just the page and the bar number, and everything
  // the Structure panel shows is looked up fresh from the model by number, so a reload never leaves
  // it holding a stale copy (the same discipline as note/chord selection).
  // Playback (SIB2-304): the bar now sounding (a score bar number), drawn as a playhead over the sheet.
  let player: Player | null = null;
  let playing = $state(false);
  let playingBar = $state<number | null>(null);
  function stopPlayback(): void {
    player?.stop();
  }

  // The mixer (SIB2-312): a way of listening kept in this browser per chart, never an op. `mixer` is what was chosen;
  // `shownMix` is that over the channels the chart really has, so a new part appears with its defaults.
  const playChannels = $derived(score === null ? [] : playbackPlan(score).channels);
  let mixer = $state<Mix>({});
  let mixerFor: string | null = null;
  $effect(() => {
    const id = score?.id ?? null;
    if (id !== mixerFor) {
      mixerFor = id;
      mixer = id === null ? {} : loadMix(id);
    }
  });
  const shownMix = $derived(mixFor(playChannels, mixer));
  function setChannel(id: string, patch: Partial<ChannelMix>): void {
    const current = shownMix[id];
    if (current === undefined || score === null) return;
    mixer = { ...shownMix, [id]: { ...current, ...patch } };
    saveMix(score.id, mixer);
    player?.setMix(mixer);
  }
  function togglePlay(): void {
    if (playing) return stopPlayback();
    if (score === null || !canPlay()) return;
    const current = score;
    playing = true;
    player = startPlayback(playbackPlan(current), {
      onbar: (index) => (playingBar = current.bars[index]?.number ?? null),
      onend: () => {
        playing = false;
        playingBar = null;
        player = null;
      },
    }, shownMix);
  }
  $effect(() => () => player?.stop());
  const playOverlay = $derived.by(() => {
    if (playingBar === null) return null;
    for (const [pageIndex, page] of pages.entries()) {
      const box = barBoxFor(pageBarBoxes(page.layout), playingBar, 0);
      if (box !== null) return { pageIndex, box };
    }
    return null;
  });

  let barSel = $state<{ pageIndex: number; barNumber: number; staffIndex: number } | null>(null);

  // The active staff and voice (ADR-0041, slice 5b): where an edit by position lands. A click on a note,
  // a rest or a bar's staff sets it; it is kept inside what the chart has (a removed staff or voice
  // falls back). A chart with one staff and one voice never shows it and addresses unqualified.
  let laneChoice = $state<Lane>(FIRST_LANE);
  const activeLane = $derived(score === null ? FIRST_LANE : clampLane(score, laneChoice));
  const multiLane = $derived(score !== null && needsQualifier(score));

  // Keyboard note input (SIB2-155). The caret state is pure (`../lib/note-input.ts`); this component owns the
  // queue that runs one key's ops at a time, because each step reads the score as the last step left it.
  let noteInput = $state<InputState | null>(null);
  let inputMessage = $state<string | null>(null);
  let showShortcuts = $state(false);
  // Copy and paste (SIB2-279): the clip lives in `../lib/clipboard.ts`; these are the status line and whether Paste has anything.
  let clipNote = $state<string | null>(null);
  let clipHeld = $state(clipboard.get() !== null);
  let inputQueue: InputAction[] = [];
  let inputBusy = false;
  const inputCtx = $derived(score === null ? null : inputContext(score));
  // The previewed note is an ordinary score through the one render path; stored data is untouched.
  const ghost = $derived(
    noteInput !== null && inputCtx !== null && score !== null && editable ? ghostScore(score, noteInput, inputCtx) : null,
  );

  // The beat under the pointer while it is over a chord band and nothing is being saved — the
  // "click above the staff to add a chord" affordance (the approved V5e interaction).
  let hoverSlot = $state<{ pageIndex: number; box: { x: number; y: number; width: number; height: number } } | null>(null);
  // The note or rest a click would select (SIB2-275): lit faintly under the pointer so a reader sees what the click hits.
  let hoverItem = $state<{ pageIndex: number; box: { x: number; y: number; width: number; height: number } } | null>(null);

  // The whole render, re-run when the score, the paper or the face changes — which is what makes
  // the switches change the page rather than only the URL.
  const pages = $derived(
    renderScore === null ? [] : renderScorePages(renderScore, { paper, pageNumbers, blankStaves, barNumbers }, { font }, noteInput !== null && editable ? new Set([noteInput.caret.bar]) : undefined),
  );
  const review = $derived(score === null ? null : reviewSummary(score));
  const bars = $derived(score === null ? 0 : score.bars.filter((bar) => bar.number !== 0).length);
  const formatLabel = $derived(FORMATS.find((f) => f.value === format)?.label ?? 'PDF');

  // The same font metrics `pages` above just rendered from — hit-testing calls the engraver's
  // own geometry functions with it rather than a second copy of them (../lib/hit-test.js).
  const musicFont = $derived(loadFont(font));

  const located = $derived.by(() => {
    if (selectedId === null || selectedPage === null) return null;
    const page = pages[selectedPage];
    if (page === undefined) return null;
    return findItem(page.layout, selectedId);
  });

  // What a screen reader hears (SIB2-269): one polite live region, written by `announce`. A selection is announced as
  // it changes, an edit as it lands; the same sentence twice in a row is still heard (it is cleared first).
  let liveMessage = $state('');
  function announce(text: string): void {
    liveMessage = '';
    void tick().then(() => (liveMessage = text));
  }

  // "Copy for Claude" (SIB2-301): the bars of whatever is selected, quoted as a prompt for an agent.
  let copiedBars = $state(false);
  const quoteBars = $derived.by((): QuotedBars | null => {
    if (score === null) return null;
    if (pickedIds.length > 0) return selectionBars(score, pickedIds);
    if (barSel !== null) return { first: barSel.barNumber, last: barSel.barNumber };
    if (chordSelection !== null) {
      const found = /bar(\d+)/.exec(chordSelection.addr);
      return found === null ? null : { first: Number(found[1]), last: Number(found[1]) };
    }
    return null;
  });
  async function copyForClaude(): Promise<void> {
    if (score === null || quoteBars === null) return;
    const text = quotePrompt(score, version, quoteBars);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // No clipboard permission (an insecure origin, or a denied prompt): say so instead of pretending.
      announce('Could not copy: the browser refused clipboard access');
      return;
    }
    copiedBars = true;
    announce(`Copied bars ${barsLabel(quoteBars)} for Claude`);
    setTimeout(() => (copiedBars = false), 1600);
  }
  // The text projection `sbscore show` prints (ADR-0009): the sheet's text alternative, kept off-screen beside it.
  const projection = $derived(score === null ? '' : projectScore(score));
  // After an action removes the control that had focus (a rail button that vanishes with the selection), focus would fall
  // to the page; it goes back to the sheet instead, where the keys still work.
  async function restoreFocus(): Promise<void> {
    await tick();
    const active = document.activeElement;
    if (active === null || active === document.body || !document.body.contains(active)) {
      document.querySelector<HTMLElement>('.sheet')?.focus({ preventScroll: true });
    }
  }

  const selection = $derived.by((): Selection | null => {
    // A part is a preview, not the editable truth, so nothing is selectable while one is shown.
    if (!editable || located === null) return null;
    const { item } = located;
    if (item.kind === 'note') {
      return {
        kind: 'note',
        id: item.noteId,
        pitch: formatPitch(item.pitch),
        duration: item.duration,
        accidental: item.accidental,
        tie: item.tie,
        // The pin is not a layout property (it changes no ink), so it is read from the model note.
        spellingPinned: notePinned(item.noteId),
        fermata: item.fermata === true,
        ...(item.dynamic === undefined ? {} : { dynamic: item.dynamic }),
        ...(item.lyrics === undefined ? {} : { lyrics: item.lyrics }),
        articulations: item.articulations ?? [],
        ...(item.drum === undefined ? {} : { drum: item.drum }),
        ...(item.head === undefined ? {} : { head: item.head }),
        tones: [
          { id: item.noteId, pitch: item.pitch, tie: item.tie, accidental: item.accidental },
          ...(item.tones ?? []).map((tone) => ({ id: tone.toneId, pitch: tone.pitch, tie: tone.tie, accidental: tone.accidental })),
        ]
          .sort((a, b) => pitchToMidi(a.pitch) - pitchToMidi(b.pitch))
          .map((tone) => ({
            id: tone.id,
            pitch: formatPitch(tone.pitch),
            tie: tone.tie,
            accidental: tone.accidental,
            spellingPinned: notePinned(tone.id),
          })),
        graces: (item.graces ?? []).map((grace) => ({
          id: grace.graceId,
          pitch: formatPitch(grace.pitch),
          value: grace.value,
          slashed: grace.slashed,
        })),
      };
    }
    return {
      kind: 'rest',
      id: item.restId,
      duration: item.duration,
      fermata: item.fermata === true,
      ...(item.dynamic === undefined ? {} : { dynamic: item.dynamic }),
    };
  });

  /** A note's spelling pin, looked up from the stored score by id — the layout item does not carry it. */
  function notePinned(noteId: Id): boolean {
    return score !== null && notePinnedIn(score, noteId);
  }

  /** The tuplet an item sits in, from the stored score, on any staff or voice (SIB2-166). */
  function tupletOfItem(itemId: Id): { actual: number; normal: number } | null {
    const found = score === null ? null : tupletOf(score, itemId);
    return found === null ? null : { actual: found.actual, normal: found.normal };
  }

  /** A chord's spelling pin, looked up from the stored score by id (the seed for the chord inspector). */
  function chordPinned(chordId: Id): boolean {
    if (score === null) return false;
    for (const bar of barViews(score)) {
      for (const chord of bar.chords) {
        if (chord.id === chordId) return chord.spellingPinned;
      }
    }
    return false;
  }

  /** Where a chord was moved by hand, from the stored score by id (SIB2-313). */
  function chordNudged(chordId: Id): { dx: number; dy: number } | null {
    if (score === null) return null;
    for (const bar of barViews(score)) {
      for (const chord of bar.chords) {
        if (chord.id === chordId) return chord.nudge ?? null;
      }
    }
    return null;
  }

  const rangeOverlay = $derived.by(() => {
    if (rangeId === null || rangePage === null) return null;
    const page = pages[rangePage];
    if (page === undefined) return null;
    const box = boxFor(pageItemBoxes(page.layout, musicFont), rangeId);
    return box === null ? null : { pageIndex: rangePage, box };
  });

  /** Everything selected, in reading order: the click, the shift-click range, and what was added. */
  const pickedIds = $derived.by((): Id[] => {
    if (score === null || !editable) return [];
    const base = selectedId === null ? [] : rangeId === null ? [selectedId] : itemsBetween(score, selectedId, rangeId);
    return liveItems(score, [...base, ...extraIds]);
  });
  const pickedNotes = $derived(score === null ? 0 : countNotes(score, pickedIds));
  const pickedOverlays = $derived.by(() => {
    if (pickedIds.length < 2) return [];
    const out: { pageIndex: number; box: { x: number; y: number; width: number; height: number } }[] = [];
    for (const [pageIndex, page] of pages.entries()) {
      const boxes = pageItemBoxes(page.layout, musicFont);
      for (const id of pickedIds) {
        if (id === selectedId || id === rangeId) continue;
        const box = boxFor(boxes, id);
        if (box !== null) out.push({ pageIndex, box });
      }
    }
    return out;
  });
  const moveTargets2 = $derived(
    score === null ? [] : allStaves(score).map((staff, at) => ({ value: `s${at + 1}`, label: `Staff ${at + 1} · ${staff.clef}` })),
  );

  /** The slur the two selected notes would make, or null when the pair is not two notes. */
  const pendingSlur = $derived.by(() => {
    if (score === null || selectedId === null || rangeId === null) return null;
    return slurOp(score, selectedId, rangeId, 'auto') === null ? null : { with: rangeId };
  });
  const slursHere = $derived(score === null || selectedId === null ? [] : slursOnNote(score, selectedId));

  // Ottava lines (SIB2-184) share the two-note selection the slur control uses.
  const ottavasHere = $derived(score === null || selectedId === null ? [] : ottavasOnNote(score, selectedId));
  async function handleOttava(shift: 'up' | 'down'): Promise<void> {
    if (score === null || selectedId === null || rangeId === null) return;
    const operation = ottavaOp(score, selectedId, rangeId, shift);
    if (operation !== null) await runOps([operation]);
  }

  /** A verse over a bar range of the selected note's staff and voice (SIB2-273). */
  async function handleLyrics(range: { first: number; last: number; verse: number; text: string }): Promise<void> {
    if (located === null) return;
    await runOps([
      {
        type: 'lyrics.set',
        payload: { staff: `s${located.staffIndex + 1}`, voice: located.voice, first: range.first, last: range.last, verse: range.verse, text: range.text },
      } as Operation,
    ]);
  }

  // Hairpins (SIB2-274) use the same two-note selection.
  const hairpinsHere = $derived(score === null || selectedId === null ? [] : hairpinsOnNote(score, selectedId));
  async function handleHairpin(shape: 'crescendo' | 'diminuendo'): Promise<void> {
    if (score === null || selectedId === null || rangeId === null) return;
    const operation = hairpinOp(score, selectedId, rangeId, shape);
    if (operation !== null) await runOps([operation]);
  }

  async function handleSlur(placement: SlurChoice): Promise<void> {
    if (score === null || selectedId === null || rangeId === null) return;
    const operation = slurOp(score, selectedId, rangeId, placement);
    if (operation !== null) await runOps([operation]);
  }

  const selectionOverlay = $derived.by(() => {
    if (selectedId === null || selectedPage === null) return null;
    const page = pages[selectedPage];
    if (page === undefined) return null;
    const box = boxFor(pageItemBoxes(page.layout, musicFont), selectedId);
    return box === null ? null : { pageIndex: selectedPage, box };
  });

  // The selected chord's current box, looked up fresh so it tracks a repaint. Null in add mode, and
  // null in edit mode once the chord no longer exists (removed here or elsewhere).
  const selectedChordBox = $derived.by((): ChordBox | null => {
    if (chordSel === null || chordSel.mode !== 'edit' || chordSel.chordId === null) return null;
    const page = pages[chordSel.pageIndex];
    if (page === undefined) return null;
    return pageChordBoxes(page.layout, musicFont).find((box) => box.chordId === chordSel?.chordId) ?? null;
  });

  const chordSelection = $derived.by((): ChordSelection | null => {
    if (!editable || chordSel === null) return null;
    // A chord edited away elsewhere leaves nothing to inspect: hide rather than dangle.
    if (chordSel.mode === 'edit' && selectedChordBox === null) return null;
    return {
      addr: chordSel.addr,
      mode: chordSel.mode,
      text: chordSel.seedText,
      barNumber: chordSel.barNumber,
      beat: chordSel.beat,
      spellingPinned: chordSel.chordId === null ? false : chordPinned(chordSel.chordId),
      nudge: chordSel.chordId === null ? null : chordNudged(chordSel.chordId),
    };
  });

  const chordOverlay = $derived.by(() => {
    if (chordSel === null) return null;
    const box = chordSel.mode === 'edit' ? selectedChordBox : chordSel.box;
    return box === null ? null : { pageIndex: chordSel.pageIndex, box };
  });

  // The selected bar's structure, read fresh from the stored score by bar number (V7c). Barlines and
  // the ending are on the model bar; the rehearsal letter and section name come from the section that
  // begins on this bar, if any. Nothing here is a layout property — the panel edits the document, not
  // the render — so like note/chord pins it is looked up from `score`, never from the layout items.
  const barStructure = $derived.by((): BarStructure | null => {
    if (!editable || barSel === null || score === null) return null;
    const bar = barByNumber(score, barSel!.barNumber);
    if (bar === null) return null;
    const section = sectionStartingAt(score, bar.number);
    return {
      barNumber: bar.number,
      addr: `bar${bar.number}`,
      isPickup: bar.number === 0,
      hasSection: section !== null,
      letter: section?.letter ?? '',
      name: section?.name ?? '',
      startBarline: bar.startBarline,
      endBarline: bar.endBarline,
      ending: bar.ending,
      lineBreak: bar.lineBreak ?? 'none',
      nav: bar.nav ?? [],
      texts: [...bar.annotations]
        .sort((a, b) => a.onset - b.onset)
        .map((a) => ({
          id: a.id,
          beat: beatOfOnset(a.onset, score!.meta.time),
          text: a.text,
          until: score!.bars.find((b) => b.id === a.lineEndBarId)?.number ?? null,
        })),
    };
  });

  const barOverlay = $derived.by(() => {
    if (barSel === null) return null;
    const page = pages[barSel.pageIndex];
    if (page === undefined) return null;
    const box = barBoxFor(pageBarBoxes(page.layout), barSel.barNumber, barSel.staffIndex);
    return box === null ? null : { pageIndex: barSel.pageIndex, box };
  });

  const caretOverlay = $derived.by(() => {
    if (ghost === null) return null;
    for (const [pageIndex, page] of pages.entries()) {
      const box = boxFor(pageItemBoxes(page.layout, musicFont), GHOST_ID);
      if (box !== null) return { pageIndex, box };
    }
    return null;
  });

  // Keep the caret on screen as it moves down the chart.
  $effect(() => {
    if (caretOverlay === null) return;
    const frame = requestAnimationFrame(() => document.querySelector('[data-testid="note-input-ghost"]')?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  });

  async function load(): Promise<void> {
    try {
      const record = await getScore(id);
      score = record.score;
      version = record.version;
      updatedAt = record.updatedAt;
      failure = null;
      onTitle(record.score.meta.title);
      onReachable(true);
    } catch (error) {
      score = null;
      onTitle(null);
      if (error instanceof OfflineError) {
        failure = { kind: 'offline', message: error.message };
        onReachable(false);
        return;
      }
      onReachable(true);
      if (error instanceof ApiError && error.status === 404) {
        failure = { kind: 'missing', message: error.message };
        return;
      }
      failure = { kind: 'error', message: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * The source-scan provenance (V14b, ADR-0019). Fetched once per opened chart (the id is fixed for
   * this component's life — `App.svelte` keys it on the id), separately from `load` because it never
   * changes with an edit: `GET /v1/scores/:id/source` answers the owning import and its page count,
   * or the empty shape for a chart with no scan behind it. A failure here is swallowed on purpose —
   * the scan is an aid to correction, not the chart, so nothing about not reaching it may disturb the
   * score view (which is exactly why the route answers a value, not a 404, for a scan-less chart).
   */
  async function loadSource(): Promise<void> {
    try {
      const provenance = await getScoreSource(id);
      if (provenance.jobId !== null && provenance.imageCount > 0) {
        source = { jobId: provenance.jobId, imageCount: provenance.imageCount };
        showSource = true;
      } else {
        source = null;
      }
      resplittable = provenance.kind === 'note-events';
    } catch {
      source = null;
    }
  }

  /** Re-split a piano draft at another pitch (SIB2-244): a NEW draft over the stored document; this chart is untouched. */
  async function handleResplit(): Promise<void> {
    if (reparsing) return;
    const point = splitPointOf(resplitText);
    if (point === null) {
      reparseError = `${JSON.stringify(resplitText.trim())} is not a pitch for the hand split — try 60 or C4.`;
      return;
    }
    reparsing = true;
    reparseError = null;
    try {
      let job = await resplitScore(id, point);
      while (job.status === 'queued' || job.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 500));
        job = await getImport(job.id);
      }
      if (job.status === 'succeeded' && job.scoreId !== null) {
        window.location.hash = hashOf({ view: 'score', id: job.scoreId });
      } else {
        reparseError = job.diagnostic ?? 'the re-split did not produce a chart';
      }
    } catch (error) {
      reparseError = error instanceof Error ? error.message : 'the re-split could not be started';
    } finally {
      reparsing = false;
    }
  }

  /**
   * Re-parse (V14e, ADR-0019): submit the chart's retained scans for a fresh OMR run and open the new
   * draft. It reuses the same server-only import path a normal import does (the runner → `Applier.import`),
   * so it is not a second write path, and it produces a *new* score — the chart on screen is untouched.
   * The job is durable (ADR-0001), so this submits, polls to a terminal status while the recogniser runs,
   * then navigates to the new draft on success (the hash change remounts the view on the new id). A
   * failure is shown in place; the original chart is still there to keep correcting by hand.
   */
  async function handleReparse(): Promise<void> {
    if (reparsing) return;
    reparsing = true;
    reparseError = null;
    try {
      let job = await reparseScore(id, reparseEngine === '' ? undefined : reparseEngine);
      while (job.status === 'queued' || job.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 500));
        job = await getImport(job.id);
      }
      if (job.status === 'succeeded' && job.scoreId !== null) {
        // Open the new draft. Keyed on the id in `App.svelte`, so this remounts the view fresh.
        window.location.hash = hashOf({ view: 'score', id: job.scoreId });
      } else {
        reparseError = job.diagnostic ?? 'the re-parse did not produce a chart';
      }
    } catch (error) {
      reparseError = error instanceof Error ? error.message : 'the re-parse could not be started';
    } finally {
      reparsing = false;
    }
  }

  function stepZoom(by: number): void {
    fitting = false;
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom + by));
  }

  function deselect(): void {
    chordMode = false;
    selectedId = null;
    selectedPage = null;
    rangeId = null;
    rangePage = null;
    extraIds = [];
    chordSel = null;
    barSel = null;
    conflict = false;
    saveError = null;
    void restoreFocus();
  }

  /**
   * A click on a sheet, in that page's own layout units (`SheetStack` did the pixel-to-unit
   * arithmetic; this is where musical meaning is decided). Missing everything counts as a
   * deselect — clicking white space is how the mockup's "Deselect" affordance behaves without a
   * second control for it.
   */
  function handleSheetClick(pageIndex: number, point: Point, extend = false, additive = false, pxPerUnit?: number): void {
    // A part view is read-only: its notes are written pitches, and an edit there would be submitted
    // against the concert score at the wrong pitch. So a click does nothing until you are on concert.
    if (saving || !editable) return;
    const page = pages[pageIndex];
    if (page === undefined) return;
    conflict = false;
    saveError = null;

    if (noteInput !== null && score !== null) {
      handleInputClick(page, point, pxPerUnit);
      return;
    }

    // A chord first: its band sits above the staff, clear of the notes, so a click there is never
    // ambiguous with a note. Clicking an existing chord edits it; clicking an empty beat in the band
    // adds one there (Q32). Only then does a click fall through to the notes and rests below.
    const slop = hitMargin(pxPerUnit);
    const itemBoxes = pageItemBoxes(page.layout, musicFont);
    const chordHit = chordAt(pageChordBoxes(page.layout, musicFont), point, slop);
    if (chordHit !== null && !chordHit.plain) {
      selectChord(pageIndex, 'edit', chordHit.chordId, chordHit.addr, chordHit.barNumber, chordHit.beat, chordHit.text, chordHit);
      return;
    }
    if (score !== null) {
      const slot = beatSlotAt(page.layout, point, score.meta.time);
      // A click straight on a notehead is the note even when its head reaches up into the chord band (a high note).
      if (slot !== null && chordHit === null && hitTest(itemBoxes, point, 0) === null) {
        selectChord(pageIndex, 'add', null, slot.addr, slot.barNumber, slot.beat, '', slot);
        return;
      }
    }

    const hit = hitTest(itemBoxes, point, slop);
    // Shift-click a second note while one is selected: the other end of a slur (SIB2-168).
    if (extend && hit !== null && selectedId !== null && hit.id !== selectedId) {
      rangeId = hit.id;
      rangePage = pageIndex;
      return;
    }
    // Ctrl/cmd-click adds a note to the selection, or takes it out again (SIB2-278).
    if (additive && hit !== null) {
      if (selectedId === null) {
        selectedId = hit.id;
        selectedPage = pageIndex;
        chordSel = null;
        barSel = null;
      } else if (hit.id !== selectedId) {
        extraIds = extraIds.includes(hit.id) ? extraIds.filter((id) => id !== hit.id) : [...extraIds, hit.id];
      }
      return;
    }
    if (hit !== null) {
      extraIds = [];
      rangeId = null;
      rangePage = null;
      chordSel = null;
      barSel = null;
      selectedId = hit.id;
      selectedTone = hit.toneId ?? null;
      selectedPage = pageIndex;
      laneChoice = { staff: hit.staffIndex + 1, voice: hit.voice };
      return;
    }

    // Nothing above the staff and no note under the click: the bar itself, so its structure (section,
    // barlines, endings) becomes editable. A barline sits on a bar edge, so clicking one lands in the
    // bar it bounds — "click the bar or its barline" (V7c). Only a click that misses every bar — the
    // margins, the gap between systems — is a deselect.
    const barHit = barAt(pageBarBoxes(page.layout), point);
    if (barHit === null) {
      deselect();
      return;
    }
    // Shift-click another bar of the same staff: select every note of the bars between (SIB2-278).
    if (extend && barSel !== null && barSel.staffIndex === barHit.staffIndex && score !== null) {
      extraIds = itemsInBars(score, barHit.staffIndex + 1, barSel.barNumber, barHit.barNumber);
      selectedId = null;
      rangeId = null;
      return;
    }
    extraIds = [];
    selectedId = null;
    chordSel = null;
    barSel = { pageIndex, barNumber: barHit.barNumber, staffIndex: barHit.staffIndex };
    // A click on an empty staff makes it active; the voice stays as chosen (clamped to what the staff has).
    laneChoice = { staff: barHit.staffIndex + 1, voice: laneChoice.voice };
  }

  /** What copy, cut and duplicate act on: the picked items, else the selected bar. */
  function copySource(): { clip: Clip; lane: Lane; first: { bar: number; onset: number }; after: { bar: number; onset: number }; remove: Operation[] } | null {
    if (score === null) return null;
    try {
      if (pickedIds.length > 0) {
        const span = selectionSpan(score, pickedIds);
        if (span === null) return null;
        return { clip: copyRange(score, span.spec), lane: span.lane, first: span.first, after: span.after, remove: selectionOps(score, pickedIds, { type: 'delete' }) };
      }
      if (barSel !== null) {
        const staff = barSel.staffIndex + 1;
        const bar = barSel.barNumber;
        const next = score.bars.map((candidate) => candidate.number).find((number) => number > bar) ?? bar + 1;
        return {
          clip: copyRange(score, { staff, from: { bar }, to: { bar } }),
          lane: { staff, voice: activeLane.voice },
          first: { bar, onset: 0 },
          after: { bar: next, onset: 0 },
          remove: [{ type: 'range.clear', payload: { staff: `s${staff}`, first: bar, last: bar, harmony: true } }],
        };
      }
    } catch (error) {
      clipNote = error instanceof Error ? error.message : String(error);
    }
    return null;
  }

  /** Put the clip in the app clipboard and, with `data` (a copy event) or when the browser allows, on the system one as JSON. */
  function holdClip(clip: Clip, verb: string, data?: DataTransfer | null): void {
    clipboard.set(clip);
    clipHeld = true;
    clipNote = `${verb} ${clipSummary(clip, score?.meta.time ?? { beats: 4, beatValue: 4 })}`;
    if (data !== undefined && data !== null) data.setData('text/plain', clipText(clip));
    else void navigator.clipboard?.writeText(clipText(clip)).catch(() => {});
  }

  async function handleCopy(cut: boolean, data?: DataTransfer | null): Promise<void> {
    const source = copySource();
    if (source === null) return;
    holdClip(source.clip, cut ? 'Cut' : 'Copied', data);
    if (cut) await runOps(source.remove);
  }

  /** Paste at the first selected item or the selected bar: the span it covers is replaced, one undo. */
  async function handlePaste(clip: Clip | null = clipboard.get()): Promise<void> {
    if (score === null || clip === null) return;
    let at: { lane: Lane; bar: number; onset: number } | null = null;
    if (pickedIds.length > 0) {
      const span = selectionSpan(score, pickedIds);
      if (span !== null) at = { lane: span.lane, ...span.first };
    } else if (barSel !== null) {
      at = { lane: { staff: barSel.staffIndex + 1, voice: activeLane.voice }, bar: barSel.barNumber, onset: 0 };
    }
    if (at === null) {
      clipNote = 'Select a note or a bar to paste at.';
      return;
    }
    if (await runOps([pasteOp(score, clip, at)])) clipNote = `Pasted ${clipSummary(clip, score.meta.time)}`;
  }

  /** Copy the selection and lay it down again right after itself. */
  async function handleDuplicate(): Promise<void> {
    const source = copySource();
    if (source === null || score === null) return;
    holdClip(source.clip, 'Duplicated');
    await runOps([pasteOp(score, source.clip, { lane: source.lane, ...source.after })]);
  }

  /** One edit over the whole selection, as one batch and so one undo (SIB2-278). */
  async function handleSelectionEdit(edit: SelectionEdit): Promise<void> {
    if (score === null) return;
    const operations = selectionOps(score, pickedIds, edit);
    if (operations.length === 0) return;
    const count = pickedIds.length;
    const ok = await runOps(operations, edit.type !== 'delete' && edit.type !== 'move');
    if (ok && edit.type === 'delete') announce(deletedWords(count));
  }

  /** Select one note or rest by id, as a click on it would, wherever it is drawn; keeps it in view (SIB2-268). */
  function selectItem(id: Id): void {
    for (const [pageIndex, page] of pages.entries()) {
      const found = findItem(page.layout, id);
      if (found === null) continue;
      extraIds = [];
      rangeId = null;
      rangePage = null;
      chordSel = null;
      barSel = null;
      selectedId = id;
      selectedTone = null;
      selectedPage = pageIndex;
      laneChoice = { staff: found.staffIndex + 1, voice: found.voice };
      void tick().then(() => document.querySelector('.hit.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      return;
    }
  }

  /**
   * The arrow keys. From a selected note or rest they walk the score (`neighbourItem`); with nothing selected they take
   * the first or last item of the selected bar, else of the active voice, so the keyboard always has a way in.
   */
  function moveSelection(step: ArrowStep): void {
    if (score === null) return;
    if (selectedId !== null) {
      const next = neighbourItem(score, selectedId, step);
      if (next !== null) selectItem(next);
      return;
    }
    const backwards = step === 'prev' || step === 'prev-bar';
    const lane = barSel === null ? activeLane : { staff: barSel.staffIndex + 1, voice: activeLane.voice };
    const first = edgeItem(score, lane, backwards ? 'last' : 'first', barSel?.barNumber);
    if (first !== null) selectItem(first);
  }

  /** `B`: the bar of the selected note, else the first bar of the active staff; again, the next bar. The keyboard's way to a bar's structure (SIB2-336). */
  function selectBarFromKeyboard(): void {
    if (score === null || !editable) return;
    const staffIndex = barSel?.staffIndex ?? (located?.staffIndex ?? activeLane.staff - 1);
    const wanted = barSel !== null ? barSel.barNumber + 1 : (located?.barNumber ?? 1);
    for (const barNumber of [wanted, 1]) {
      for (const [pageIndex, page] of pages.entries()) {
        if (barBoxFor(pageBarBoxes(page.layout), barNumber, staffIndex) === null) continue;
        extraIds = [];
        selectedId = null;
        chordSel = null;
        barSel = { pageIndex, barNumber, staffIndex };
        laneChoice = { staff: staffIndex + 1, voice: laneChoice.voice };
        announce(`Bar ${barNumber} selected`);
        return;
      }
    }
  }

  function selectAllInStaff(): void {
    if (score === null || !editable) return;
    deselect();
    extraIds = itemsInStaff(score, activeLane.staff);
  }

  // Dragging a note (SIB2-307): grab a notehead, drop it on another beat to move it (one batch, one undo) or stay on its beat
  // and drag up or down to re-pitch it. The planning and the ops are `lib/drag.ts`; this holds the gesture's state.
  let drag = $state<{ pageIndex: number; anchor: Id; ids: Id[]; start: Point; plan: DragPlan } | null>(null);
  const dragPreview = $derived.by(() => {
    if (drag === null || drag.plan.kind === 'none') return null;
    return { pageIndex: drag.pageIndex, box: drag.plan.ghost, kind: drag.plan.kind };
  });

  function handleDragStart(pageIndex: number, point: Point): boolean {
    if (saving || !editable || noteInput !== null || score === null) return false;
    const page = pages[pageIndex];
    if (page === undefined) return false;
    // Straight on a notehead only, so the slop that eases a click never turns a press on a bar into a drag. A rest stays put.
    const hit = hitTest(pageItemBoxes(page.layout, musicFont), point, 0);
    if (hit === null || hit.kind !== 'note') return false;
    drag = { pageIndex, anchor: hit.id, ids: pickedIds.includes(hit.id) ? [...pickedIds] : [hit.id], start: point, plan: { kind: 'none' } };
    return true;
  }

  function handleDragMove(pageIndex: number, point: Point): void {
    const page = pages[pageIndex];
    if (drag === null || score === null || page === undefined) return;
    drag.plan = planDrag({ score, page: page.layout, boxes: pageItemBoxes(page.layout, musicFont), anchor: drag.anchor, start: drag.start, now: point });
  }

  async function handleDragEnd(_pageIndex: number, _point: Point, commit: boolean, moved: boolean): Promise<void> {
    const done = drag;
    drag = null;
    if (done === null || score === null || !commit || !moved || done.plan.kind === 'none') return;
    const operations = dragOps(score, done.ids, done.anchor, done.plan);
    if (operations.length === 0) return;
    // A pitch drag keeps the notes picked (a second drag carries on); a move makes new notes, so nothing stays picked.
    if (done.plan.kind === 'pitch' && !pickedIds.includes(done.anchor)) selectItem(done.anchor);
    const ok = await runOps(operations, done.plan.kind === 'pitch');
    if (ok) announce(dragWords(done.plan, done.ids.length));
  }

  /** In note input a click only moves the caret: onto a note (typing then overwrites it) or to the end of a bar's music. */
  function handleInputClick(page: (typeof pages)[number], point: Point, pxPerUnit?: number): void {
    if (score === null || noteInput === null) return;
    const ctx = inputContext(score);
    const hit = hitTest(pageItemBoxes(page.layout, musicFont), point, hitMargin(pxPerUnit));
    if (hit !== null) {
      if (hit.id === GHOST_ID) return;
      const found = findItem(page.layout, hit.id);
      if (found === null) return;
      const lane = { staff: found.staffIndex + 1, voice: found.voice };
      const at = caretAtItem(lane, found.barNumber, found.item.beat, score.meta.time);
      noteInput = startInput(ctx, lane, { bar: at.bar, onset: at.onset }, noteInput.duration);
      inputMessage = null;
      return;
    }
    const barHit = barAt(pageBarBoxes(page.layout), point);
    if (barHit === null) return;
    const lane = clampLane(score, { staff: barHit.staffIndex + 1, voice: noteInput.caret.lane.voice });
    noteInput = startInput(ctx, lane, { bar: barHit.barNumber }, noteInput.duration);
    inputMessage = null;
  }

  /** Open note input at the selected note or bar, else the first bar of the active lane with no notes in it. */
  function startNoteInput(): void {
    if (score === null || !editable || noteInput !== null) return;
    const ctx = inputContext(score);
    const lane = activeLane;
    const from =
      located !== null && located.item.kind === 'note' && selectedId !== null
        ? { bar: located.barNumber, onset: onsetOfBeat(located.item.beat, score.meta.time) }
        : barSel !== null
          ? { bar: barSel.barNumber }
          : {};
    const laneFrom = located !== null ? { staff: located.staffIndex + 1, voice: located.voice } : lane;
    deselect();
    noteInput = startInput(ctx, laneFrom, from);
    inputMessage = null;
  }

  // A MIDI keyboard plays into note input (SIB2-306) for as long as it is open; refused or absent Web MIDI is silent.
  const inNoteInput = $derived(noteInput !== null);
  $effect(() => {
    if (!inNoteInput) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void listenToMidi((action) => dispatchInput(action)).then((close) => {
      if (cancelled) close();
      else stop = close;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  });

  /** Leave a part view for the concert score, where editing is on again (SIB2-332). */
  function backToConcert(): void {
    instrument = 'concert';
    activeView = '';
    written = false;
  }

  function stopNoteInput(): void {
    void flushBurst();
    noteInput = null;
    inputMessage = null;
    inputQueue = [];
  }

  // Undoing a burst of note input as one unit (SIB2-282, the ADR-0003 amendment). Each key is its own batch; this counts the
  // run of them that were this tab's own contiguous writes (the version advanced by exactly one per write), and when the
  // burst ends (the mode is left, two seconds pass with no key, or something else is about to write or undo) it asks the
  // server to fold them into one undoable unit. A version that jumped means someone else wrote in between: counting starts
  // again from there, so the group never swallows their edit. A refused group (409, 422) just leaves the keys undoable one
  // at a time, which is what they were.
  const BURST_PAUSE_MS = 2000;
  let burstCount = 0;
  let burstVersion: number | null = null;
  let burstTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing: Promise<void> | null = null;

  function noteBurst(before: number, after: number): void {
    if (burstTimer !== null) clearTimeout(burstTimer);
    if (after !== before + 1 || (burstCount > 0 && burstVersion !== before)) {
      burstCount = after === before + 1 ? 1 : 0;
      burstVersion = after === before + 1 ? after : null;
    } else {
      burstCount += 1;
      burstVersion = after;
    }
    burstTimer = burstCount >= 2 ? setTimeout(() => void flushBurst(), BURST_PAUSE_MS) : null;
  }

  /** Close the burst: wait for the keys in flight, then group what was written. Safe to call any time, and from many places. */
  function flushBurst(): Promise<void> {
    if (burstTimer !== null) {
      clearTimeout(burstTimer);
      burstTimer = null;
    }
    if (flushing !== null) return flushing;
    if (burstCount < 2) {
      burstCount = 0;
      burstVersion = null;
      return Promise.resolve();
    }
    flushing = (async () => {
      try {
        while (inputBusy || saving) await new Promise((resolve) => setTimeout(resolve, 20));
        const count = burstCount;
        const at = burstVersion;
        burstCount = 0;
        burstVersion = null;
        if (score === null || at === null || count < 2 || at !== version) return;
        try {
          await groupScore(score.id, count, at);
          undoNote = `${count} notes`;
          await load();
        } catch {
          // Someone else wrote, or the server would not fold that many: the keys stay undoable one at a time.
        }
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  }

  /**
   * Run one key's action. Actions queue and run one at a time: each reads the score the previous one left, so
   * typing ahead of the server stays correct. A refused write puts the caret back where it was, drops what was
   * typed after it, and says why in the panel; a stale version reloads rather than retries (ADR-0003).
   */
  function dispatchInput(action: InputAction): void {
    inputQueue.push(action);
    void pumpInput();
  }

  async function pumpInput(): Promise<void> {
    if (inputBusy) return;
    inputBusy = true;
    try {
      for (let next = inputQueue.shift(); next !== undefined; next = inputQueue.shift()) {
        if (score === null || noteInput === null) break;
        const before = noteInput;
        const result = stepInput(before, next, inputContext(score));
        if (result.exit) {
          stopNoteInput();
          break;
        }
        noteInput = result.state;
        inputMessage = result.message;
        if (result.ops.length === 0) continue;
        const wrote = version;
        const ok = await runOps(result.ops, true, true);
        if (ok) {
          noteBurst(wrote, version);
          continue;
        }
        inputQueue = [];
        if (conflict) {
          conflict = false;
          await load();
          inputMessage = 'The chart changed somewhere else, so it was reloaded. Carry on from the caret.';
        }
        if (score !== null) noteInput = startInput(inputContext(score), before.caret.lane, { bar: before.caret.bar, onset: before.caret.onset }, before.duration);
      }
    } finally {
      inputBusy = false;
    }
  }

  function selectChord(
    pageIndex: number,
    mode: 'add' | 'edit',
    chordId: Id | null,
    addr: string,
    barNumber: number,
    beat: number,
    seedText: string,
    box: { x: number; y: number; width: number; height: number },
  ): void {
    selectedId = null;
    selectedPage = null;
    barSel = null;
    chordSel = { pageIndex, mode, chordId, addr, barNumber, beat, seedText, box };
  }

  /** The pointer moved over a sheet: light the add-a-chord marker if it is in an empty band beat. */
  function handleSheetHover(pageIndex: number, point: Point | null, pxPerUnit?: number): void {
    hoverItem = null;
    if (point === null || saving || score === null || !editable) {
      hoverSlot = null;
      return;
    }
    const page = pages[pageIndex];
    if (page === undefined) {
      hoverSlot = null;
      return;
    }
    // Don't offer "add" where a chord already sits — that is an edit target, not an empty beat.
    if (chordAt(pageChordBoxes(page.layout, musicFont), point, hitMargin(pxPerUnit)) !== null) {
      hoverSlot = null;
      return;
    }
    const itemBoxes = pageItemBoxes(page.layout, musicFont);
    const over = hitTest(itemBoxes, point, hitMargin(pxPerUnit));
    if (over !== null && noteInput === null) {
      const box = boxFor(itemBoxes, over.id);
      if (box !== null) hoverItem = { pageIndex, box };
    }
    if (over !== null && hitTest(itemBoxes, point, 0) !== null) {
      hoverSlot = null;
      return;
    }
    const slot = beatSlotAt(page.layout, point, score.meta.time);
    hoverSlot = slot === null ? null : { pageIndex, box: slot };
  }

  async function handleChordSave(text: string, spellingPinned: boolean): Promise<void> {
    if (score === null || chordSel === null) return;
    await runOps([{ type: 'chord.set', target: chordSel.addr, payload: { text, spellingPinned } }]);
  }

  /** Put the chord field on a beat: the chord already there, or an empty slot. False when the bar is not on a page. */
  function goToChordSlot(barNumber: number, beat: number): boolean {
    if (score === null) return false;
    for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
      const layoutPage = pages[pageIndex]!.layout;
      const slot = beatSlotFor(layoutPage, barNumber, beat, score.meta.time);
      if (slot === null) continue;
      const existing = pageChordBoxes(layoutPage, musicFont).find((box) => !box.plain && box.barNumber === barNumber && box.beat === beat);
      if (existing !== undefined) selectChord(pageIndex, 'edit', existing.chordId, existing.addr, barNumber, beat, existing.text, existing);
      else selectChord(pageIndex, 'add', null, slot.addr, barNumber, beat, '', slot);
      return true;
    }
    return false;
  }

  /** Open chord entry at the selected chord, bar or note, else the first bar (beat 1 of it). */
  function startChordEntry(): void {
    if (score === null || !editable || noteInput !== null) return;
    const bar = chordSel?.barNumber ?? barSel?.barNumber ?? located?.barNumber ?? 1;
    const beat = chordSel?.beat ?? 1;
    deselect();
    if (goToChordSlot(bar, beat)) {
      chordMode = true;
      announce('Chord entry');
    }
  }

  function stopChordEntry(): void {
    deselect();
    announce('Chord entry ended');
  }

  /**
   * Space or Tab in the chord field (`step` 1) or Shift+Tab (`-1`): write what was typed, if anything new,
   * and move to the next beat (the first of the next bar after the last). Past either end it stops.
   */
  async function handleChordAdvance(text: string, spellingPinned: boolean, step: 1 | -1 | 'bar' | '-bar'): Promise<void> {
    if (score === null || chordSel === null) return;
    const { barNumber, beat } = chordSel;
    if (text !== '' && text !== chordSel.seedText) {
      const ok = await runOps([{ type: 'chord.set', target: chordSel.addr, payload: { text, spellingPinned } }], true);
      if (!ok) return;
    }
    const beats = score.meta.time.beats;
    let nextBar = barNumber;
    // Ctrl/⌘+→ and ←: the first beat of the next bar, or of the one before (SIB2-342).
    let nextBeat = step === 'bar' ? beats + 1 : step === '-bar' ? 0 : beat + step;
    if (step === '-bar') {
      nextBar -= 1;
      nextBeat = 1;
    } else if (nextBeat > beats) {
      nextBar += 1;
      nextBeat = 1;
    } else if (nextBeat < 1) {
      nextBar -= 1;
      nextBeat = beats;
    }
    if (nextBar < 1 || nextBar > score.bars.length || !goToChordSlot(nextBar, nextBeat)) {
      stopChordEntry();
      return;
    }
    chordMode = true;
  }

  /**
   * Transpose the whole chart into a new concert key (V6e, ADR-0016). Unlike Face, Paper and Part —
   * which only change what is drawn — this is a **mutation**: it posts a `transpose` op to the one
   * write path and re-reads, so the version bumps and it is undoable later like any edit. A no-op
   * when the target is the key the chart is already in.
   */
  async function handleTranspose(): Promise<void> {
    const target = TARGET_KEYS[transposeIndex];
    if (score === null || target === undefined || keyEquals(target.key, score.meta.key)) return;
    deselect();
    await runOps([{ type: 'transpose', payload: { to: target.key } }]);
  }

  async function handleChordNudge(dx: number, dy: number): Promise<void> {
    if (score === null || chordSel === null) return;
    await runOps([{ type: 'nudge.set', target: chordSel.addr, payload: { object: 'chord', dx, dy } }], true);
  }

  async function handleChordRemove(): Promise<void> {
    if (score === null || chordSel === null || chordSel.mode !== 'edit') return;
    await runOps([{ type: 'chord.rm', target: chordSel.addr }]);
  }

  /**
   * `note.set` for a note; `rest.rm` + `rest.add` in one batch for a rest, because there is no
   * `rest.set` verb and inventing one is a slice-level decision this card does not get to make
   * (KAN-589). The add's target is a position — `bar12.beat3` — because the rm just freed that
   * beat and the new rest has no id yet to address by.
   *
   * Success re-reads the score rather than trusting `ApplyResult`'s content, the same reasoning
   * as the SSE event payload: this response says an edit landed, not what the chart now says.
   * A 409 is the one path that does not re-read — it shows the conflict panel, and reloading is
   * the only way out of it (ADR-0003).
   */
  async function handleSave(edits: NoteEdits | RestEdits): Promise<void> {
    // Each control saves as it changes (SIB2-329), so a second change can arrive while the first is in flight: wait for it,
    // so the write carries the version the re-read produced and never raises a false conflict.
    for (let waited = 0; saving && waited < 10_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    if (score === null || located === null || selectedId === null) return;
    // A rest is replaced by position, so the address names the staff and voice the rest sits in.
    const here = qualifierOf(score, { staff: located.staffIndex + 1, voice: located.voice });

    const operations: Operation[] =
      located.item.kind === 'note'
        ? [{ type: 'note.set', target: selectedId, payload: edits as NoteEdits }]
        : [
            { type: 'rest.rm', target: selectedId },
            {
              type: 'rest.add',
              target: `${here}bar${located.barNumber}.beat${located.item.beat}`,
              payload: { duration: (edits as RestEdits).duration },
            },
            // `rest.add` makes a new rest, which would drop the old one's fermata (SIB2-183).
            ...(located.item.fermata === true
              ? [{ type: 'fermata.set', target: `${here}bar${located.barNumber}.beat${located.item.beat}` } as Operation]
              : []),
          ];

    // A note keeps its id through `note.set`, so it stays selected for the next change. A rest is replaced, which gives it a new id.
    if (await runOps(operations, located.item.kind === 'note') && located.item.kind === 'note') announce('Change saved');
  }

  /** Add a pitch to the selected chord (SIB2-243): `note.add` onto the chord's own onset with its duration. */
  async function handleToneAdd(pitch: string): Promise<void> {
    if (selectedId === null || located === null || located.item.kind !== 'note') return;
    await runOps([{ type: 'note.add', target: selectedId, payload: { pitch, duration: located.item.duration } } as Operation], true);
  }

  /** Remove one pitch of the selected chord by its written pitch, addressed by position (`bar3.beat2.E4`). */
  async function handleToneRemove(pitch: string): Promise<void> {
    if (score === null || located === null || located.item.kind !== 'note') return;
    const here = qualifierOf(score, { staff: located.staffIndex + 1, voice: located.voice });
    await runOps([{ type: 'note.rm', target: chordToneAddress(here, located.barNumber, located.item.beat, pitch) } as Operation], true);
  }

  /** The staves the selected note could move to (every other one), for the inspector's Move to other staff (SIB2-244). */
  const moveTargets = $derived.by(() => {
    if (score === null || located === null || located.item.kind !== 'note') return [];
    const staves = allStaves(score);
    return staves
      .map((staff, at) => ({ to: `s${at + 1}`, label: `Staff ${at + 1} · ${staff.clef}`, at }))
      .filter((target) => target.at !== located.staffIndex)
      .map(({ to, label }) => ({ to, label }));
  });

  /** Re-home the selected note (or the chosen head of its chord, alone) on another staff: `note.move`. */
  async function handleMove(to: string): Promise<void> {
    if (score === null || located === null || located.item.kind !== 'note') return;
    const here = qualifierOf(score, { staff: located.staffIndex + 1, voice: located.voice });
    const address = `${here}bar${located.barNumber}.beat${located.item.beat}`;
    const chosen = selection?.kind === 'note' && selection.tones.length > 1 ? selection.tones.find((tone) => tone.id === selectedTone) : undefined;
    await runOps([moveNoteOp(chosen === undefined ? address : `${address}.${chosen.pitch}`, to)]);
  }

  /** Change one pitch of the selected chord's tie, accidental or spelling pin (SIB2-252): `note.set` at its pitch address. */
  async function handleToneSet(pitch: string, change: { tie?: TieRole; accidental?: AccidentalDisplay; spellingPinned?: boolean }): Promise<void> {
    if (score === null || located === null || located.item.kind !== 'note') return;
    const here = qualifierOf(score, { staff: located.staffIndex + 1, voice: located.voice });
    await runOps([{ type: 'note.set', target: chordToneAddress(here, located.barNumber, located.item.beat, pitch), payload: change } as Operation], true);
  }

  /** Bracket a run as a tuplet from the selected item, or take it off (SIB2-166). One op, so one undo. */
  async function handleSetTuplet(actual: number, normal: number, count: number): Promise<void> {
    if (selectedId === null) return;
    await runOps([{ type: 'tuplet.set', target: selectedId, payload: { actual, normal, count } }]);
  }

  async function handleRemoveTuplet(): Promise<void> {
    if (selectedId === null) return;
    await runOps([{ type: 'tuplet.rm', target: selectedId }]);
  }

  /**
   * Save a bar's structure (V7c). The panel hands over the bar's desired section, barlines and
   * ending; this turns the diff against what the bar carries now into the minimal batch of the ops
   * V7a/V7b built — `section.set`/`section.rm`, `barline.set`, `ending.set`/`ending.rm` — and posts
   * them as one unit, so undo reverts the whole structural edit at once. Editing the letter/name
   * fields to empty removes the section; the panel does not author a label-less boundary (the CLI
   * does), which keeps two text fields meaning exactly one thing.
   */
  async function handleStructureSave(edits: StructureEdits): Promise<void> {
    // Each control saves as it changes (SIB2-325), so a second change can arrive while the first is in flight:
    // wait for it, then diff against the bar the re-read produced, or its stale version would raise a false conflict.
    for (let waited = 0; saving && waited < 10_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    if (score === null || barStructure === null) return;
    const operations = structureOps(barStructure, edits);
    // Nothing changed: skip the round trip rather than post an empty batch (the server refuses one).
    if (operations.length === 0) return;
    // The bar stays selected, so the next control is set without clicking the bar again.
    if (await runOps(operations, true)) announce('Change saved');
  }

  /**
   * The write half every inspector shares: submit to the one write path, then re-read rather than
   * trust the response (`changed[]` names ids, not values), and deselect. A 409 is the one path that
   * does not re-read — it raises the conflict panel, and reloading is the only way out (ADR-0003).
   */
  async function runOps(operations: Operation[], keepSelection = false, burst = false): Promise<boolean> {
    if (score === null) return false;
    // Any write that is not a note-input key closes the burst before it, so the group never reaches past it (SIB2-282).
    if (!burst) await flushBurst();
    saving = true;
    saveError = null;
    try {
      await submitOps(score.id, { operations, expectedVersion: version });
      writeFailure = null;
      canUndoServer = true;
      canRedoServer = false;
      if (!burst) undoNote = null;
      await load();
      // A chord is built a pitch at a time (SIB2-243), so adding or removing one keeps the chord selected.
      if (!keepSelection) {
        deselect();
        announce('Change saved');
      }
      void restoreFocus();
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        conflict = true;
        return false;
      }
      if (writeUnanswered(error, () => runOps(operations, keepSelection))) return false;
      saveError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      saving = false;
    }
  }

  /** Put a note or a rest at a beat of the selected bar, in the active staff and voice (slice 5b). */
  async function handleNewItem(item: NewItemSpec): Promise<boolean> {
    if (score === null || barSel === null) return false;
    const lane = { staff: barSel.staffIndex + 1, voice: activeLane.voice };
    // The bar stays selected (SIB2-265), so the next note is typed without clicking the bar again.
    return await runOps([newItemOp(qualifierOf(score, lane), barSel.barNumber, item)], true);
  }

  async function handleReload(): Promise<void> {
    deselect();
    await load();
  }

  /**
   * Undo and redo (V8a, ADR-0003). Same recovery path as `runOps`: submit, re-read, deselect, and a
   * 409 raises the conflict panel rather than retrying at the server's version. A move that did
   * nothing — the undo floor or the redo head — comes back `moved: false`, and the re-read is a
   * cheap no-op, so ctrl-Z past the first edit is quiet rather than an error.
   */
  async function runMove(direction: 'undo' | 'redo'): Promise<void> {
    if (score === null || !editable) return;
    // Keys typed ahead are still being written: wait for them, then close the burst, so this undo reverses all of it and
    // is not swallowed by a write in flight (SIB2-282). Bounded, so a stuck request cannot hold the key forever.
    for (let waited = 0; (inputBusy || saving) && waited < 10_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    await flushBurst();
    if (score === null || saving) return;
    saving = true;
    saveError = null;
    try {
      const moved = await (direction === 'undo' ? undoScore : redoScore)(score.id, version);
      canUndoServer = moved.canUndo;
      canRedoServer = moved.canRedo;
      undoNote = null;
      writeFailure = null;
      await load();
      deselect();
      announce(direction === 'undo' ? 'Undone' : 'Redone');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        conflict = true;
        return;
      }
      if (writeUnanswered(error, async () => (await runMove(direction), true))) return;
      saveError = error instanceof Error ? error.message : String(error);
    } finally {
      saving = false;
    }
  }

  /** A field with its own undo stack: ctrl-Z there is text editing, not a document undo. */
  function isTextField(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
  }

  /**
   * The note-input keys (SIB2-155). `N` opens the mode; while it is open the keys of `actionForKey` are claimed and
   * everything else (ctrl-Z, the browser's own shortcuts) passes through. `?` shows the shortcut list anywhere.
   * Stands down over a text field, and Enter/Space over a focused button (they press it).
   */
  // Ctrl/Cmd C, X and V arrive as clipboard events, which need no permission and carry the text. Stand down in a text field.
  $effect(() => {
    const live = (event: ClipboardEvent): boolean =>
      noteInput === null && !showShortcuts && !isTextField(event.target) && score !== null && editable && !saving;
    const oncopy = (event: ClipboardEvent): void => {
      if (!live(event) || copySource() === null) return;
      event.preventDefault();
      void handleCopy(false, event.clipboardData);
    };
    const oncut = (event: ClipboardEvent): void => {
      if (!live(event) || copySource() === null) return;
      event.preventDefault();
      void handleCopy(true, event.clipboardData);
    };
    const onpaste = (event: ClipboardEvent): void => {
      if (!live(event)) return;
      const clip = parseClipText(event.clipboardData?.getData('text/plain') ?? '') ?? clipboard.get();
      if (clip === null) return;
      event.preventDefault();
      void handlePaste(clip);
    };
    window.addEventListener('copy', oncopy);
    window.addEventListener('cut', oncut);
    window.addEventListener('paste', onpaste);
    return () => {
      window.removeEventListener('copy', oncopy);
      window.removeEventListener('cut', oncut);
      window.removeEventListener('paste', onpaste);
    };
  });

  /**
   * What a chart-level action does (SIB2-268, SIB2-308). The key handler below calls it with the event, the command
   * palette with none; both have already checked the chart is editable and not saving.
   */
  function performAction(action: ChartAction, event: KeyboardEvent | null): void {
    if (score === null) return;
    if (action.startsWith('voice-')) {
      if (!multiLane) return;
      const voice = voiceForKey(score, activeLane, action.slice('voice-'.length));
      if (voice === null) return;
      event?.preventDefault();
      laneChoice = { staff: activeLane.staff, voice };
      return;
    }
    switch (action) {
      case 'note-input':
        event?.preventDefault();
        startNoteInput();
        return;
      case 'chord-entry':
        event?.preventDefault();
        if (chordMode) stopChordEntry();
        else startChordEntry();
        return;
      case 'select-bar':
        event?.preventDefault();
        selectBarFromKeyboard();
        return;
      case 'select-all':
        event?.preventDefault();
        selectAllInStaff();
        return;
      case 'delete':
        if (pickedIds.length > 0) {
          event?.preventDefault();
          void handleSelectionEdit({ type: 'delete' });
        } else if (chordSel !== null && chordSel.mode === 'edit') {
          event?.preventDefault();
          void handleChordRemove();
        }
        return;
      case 'deselect':
        if (pickedIds.length > 0 || barSel !== null || chordSel !== null) {
          deselect();
          announce('Selection cleared');
        }
        return;
      case 'next':
      case 'prev':
      case 'next-bar':
      case 'prev-bar':
      case 'up':
      case 'down':
        event?.preventDefault();
        moveSelection(action);
        return;
    }
  }

  /** A command chosen in the palette, run on this chart (SIB2-308). Says why when it cannot be, like a refused key would not. */
  function runCommand(command: Command): void {
    const target = command.target;
    if (target.kind === 'panel') {
      if (!revealPanel(target.panel)) announce(`The ${target.panel} panel is not shown for this chart`);
      return;
    }
    if (target.kind === 'selection') {
      if (!editable) announce('Switch the part to concert pitch to edit');
      else if (pickedIds.length === 0 && barSel === null && chordSel === null) announce(target.hint);
      else if (!revealSelected()) announce(target.hint);
      return;
    }
    if (target.kind !== 'action') return;
    const action = target.action;
    if (action === 'help') showShortcuts = !showShortcuts;
    else if (action === 'undo' || action === 'redo') {
      if (editable) void runMove(action);
      else announce('Switch the part to concert pitch to edit');
    } else if (action === 'play') togglePlay();
    else if (noteInput !== null) announce('Leave note input first (Esc)');
    else if (!editable || saving) announce(saving ? 'Saving, try again in a moment' : 'Switch the part to concert pitch to edit');
    else performAction(action, null);
  }

  $effect(() => registerChartHost({ run: runCommand }));

  /**
   * Every key of the score view goes through the one table in `../lib/keymap.ts` (SIB2-268), which is also what the `?`
   * overlay prints: undo/redo, the note-input switch, the voice digits, and the selection keys (arrows, Delete, Escape,
   * select-all). While note input is open the table claims only undo, redo and `?`; every other key is the mode's
   * (`actionForKey`). Stands down over a text field, and for the keys a focused control owns (a select's arrows, a
   * button's Enter), so the rail's own controls keep working from the keyboard. Reads the live state at the keypress.
   */
  $effect(() => {
    function onKey(event: KeyboardEvent): void {
      if (isTextField(event.target) || score === null) return;
      const tag = event.target instanceof HTMLElement ? event.target.tagName : '';
      const control = ['BUTTON', 'SELECT', 'A', 'SUMMARY'].includes(tag);
      const action = chartActionFor(event, noteInput !== null);
      if (action === 'help') {
        event.preventDefault();
        showShortcuts = !showShortcuts;
        return;
      }
      if (action === 'undo' || action === 'redo') {
        if (!editable) return;
        event.preventDefault();
        void runMove(action);
        return;
      }
      if (action === 'play' && !control) {
        event.preventDefault();
        togglePlay();
        return;
      }
      if (showShortcuts) return;
      if (noteInput !== null) {
        if (!editable) return;
        const input = actionForKey(event);
        if (input === null) return;
        if (control && input.type === 'advance') return;
        event.preventDefault();
        dispatchInput(input);
        return;
      }
      if (action === null || !editable || saving) return;
      // A focused control owns its own keys: a select's arrows, a button's Delete, a link's Enter.
      if (control) return;
      performAction(action, event);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /**
   * Live updates (V4d, SLICES.md V4 step 5). One stream per mounted chart: `App.svelte` keys this
   * component on the id, so `id` is fixed here and the effect opens exactly one connection and
   * closes it on unmount (the teardown `watchScore` returns is the effect's cleanup).
   *
   * A `changed` frame carries the version that now exists. If that is not the version on screen,
   * re-read — the same recovery `handleSave` runs, and what the server's `{version}`-only payload
   * was shaped for (`change-bus.ts`). Three frames are deliberately no-ops: the stream's opening
   * catch-up frame (its version is the one we just loaded), a change we made ourselves (`load`
   * already moved us there), and any frame that lands mid-save — that one is left to the save's own
   * re-read rather than raced with it. A `deleted` frame means the chart is gone; there is no
   * version to re-read to, so it becomes the same "no chart with that id" state a 404 does.
   */
  $effect(() =>
    watchScore(id, {
      onChanged: (incoming) => {
        if (score !== null && !saving && incoming !== version) void load();
      },
      onConnection: (up) => {
        streamUp = up;
        onReachable(up);
      },
      onDeleted: () => {
        score = null;
        onTitle(null);
        deselect();
        failure = { kind: 'missing', message: 'this chart was deleted.' };
      },
    }),
  );

  void load();
  void loadSource();
</script>

{#if failure !== null}
  <div class="failure">
    <div class="state">
      <h2>
        {#if failure.kind === 'offline'}No answer from the server.
        {:else if failure.kind === 'missing'}No chart with that id.
        {:else}The server refused that.{/if}
      </h2>
      <p>{failure.message}</p>
      {#if failure.kind === 'offline'}
        <div class="term"><span class="prompt">{'$ '}</span>{SERVE_COMMAND}</div>
      {/if}
    </div>
  </div>
{:else if score !== null}
  {#if writeFailure !== null}
    <ConnectionBanner
      title="Not saved."
      detail={writeFailure.message}
      busy={retrying}
      onretry={() => void retryWrite()}
      ondismiss={() => (writeFailure = null)}
    />
  {:else if !streamUp}
    <ConnectionBanner title="Connection lost." detail="Reconnecting to the server. Edits will not save until it answers." />
  {/if}
  <section class="score" class:rail-open={railOpen} class:rail-hidden={railHidden}>
    <aside class="rail" class:open={railOpen}>
      <button type="button" class="rail-toggle" aria-expanded={railOpen} onclick={() => (railOpen = !railOpen)}>
        <span class="grip" aria-hidden="true"></span>Controls
      </button>
      <div class="rail-head">
        <h2 class="rail-title" class:untitled={score.meta.title === ''}>
          {displayTitle(score.meta.title)}
        </h2>
        {#if score.meta.composer !== ''}
          <p class="rail-by">{score.meta.composer}</p>
        {/if}
      </div>

      <div class="group rail-selected" bind:this={selectedPane} data-testid="selected-pane">
        <h3>Selected</h3>
        {#if quoteBars !== null}
          <div class="quote">
            <button type="button" class="quote-btn" onclick={() => void copyForClaude()}>
              {copiedBars ? 'Copied' : 'Copy for Claude'}
            </button>
            <InfoTip label="What this copies">
              <p>Puts the selected bars on the clipboard as a prompt: their text view with the real addresses, the chart's version, and a line to finish. <code>{CLI_BINARY} show {score.id} --bars {barsLabel(quoteBars)}</code> prints the same view.</p>
            </InfoTip>
          </div>
        {/if}
        {#if chordSelection !== null}
          {#key `${chordSelection.mode}:${chordSelection.addr}`}
            <ChordInspector
              chord={chordSelection}
              {conflict}
              {saving}
              error={saveError}
              onsave={handleChordSave}
              onadvance={handleChordAdvance}
              entry={chordMode}
              onremove={handleChordRemove}
              onnudge={handleChordNudge}
              ondeselect={deselect}
              onreload={handleReload}
            />
          {/key}
        {:else if selection !== null}
          {#key selection.id}
            <Inspector
              {selection}
              lane={multiLane && located !== null
                ? laneLabel(score, { staff: located.staffIndex + 1, voice: located.voice })
                : null}
              {conflict}
              {saving}
              error={saveError}
              pendingSlur={pendingSlur}
              slurs={slursHere}
              onfermata={(on) =>
                void runOps([{ type: on ? 'fermata.set' : 'fermata.rm', target: selection!.id } as Operation])}
              ondynamic={(value) =>
                void runOps([
                  value === null
                    ? ({ type: 'dynamic.rm', target: selection!.id } as Operation)
                    : ({ type: 'dynamic.set', target: selection!.id, payload: { value } } as Operation),
                ])}
              onlyric={(change) =>
                void runOps([
                  {
                    type: 'lyric.set',
                    target: selection!.id,
                    payload: { text: change.text, verse: change.verse, ...(change.extend ? { extend: true } : {}) },
                  } as Operation,
                ])}
              onrmlyric={(verse) => void runOps([{ type: 'lyric.rm', target: selection!.id, payload: { verse } } as Operation])}
              onlyrics={(range) => void handleLyrics(range)}
              lyricBars={located === null ? null : { bar: located.barNumber, last: score?.bars[score.bars.length - 1]?.number ?? located.barNumber }}
              hairpins={hairpinsHere}
              onhairpin={(shape) => void handleHairpin(shape)}
              onrmhairpin={(id) => void runOps([removeHairpinOp(id)])}
              onslur={(placement) => void handleSlur(placement)}
              onrmslur={(id) => void runOps([removeSlurOp(id)])}
              ottavas={ottavasHere}
              onottava={(shift) => void handleOttava(shift)}
              onrmottava={(id) => void runOps([removeOttavaOp(id)])}
              ongraceadd={(grace) =>
                void runOps([{ type: 'grace.add', target: selection!.id, payload: grace } as Operation])}
              ongracerm={(id) => void runOps([{ type: 'grace.rm', target: id } as Operation])}
              {selectedTone}
              ontoneadd={(pitch) => void handleToneAdd(pitch)}
              ontonerm={(pitch) => void handleToneRemove(pitch)}
              ontoneset={(pitch, change) => void handleToneSet(pitch, change)}
              {moveTargets}
              onmove={(to) => void handleMove(to)}
              onsave={handleSave}
              tuplet={tupletOfItem(selection.id)}
              onsettuplet={handleSetTuplet}
              onremovetuplet={handleRemoveTuplet}
              ondeselect={deselect}
              onreload={handleReload}
            />
          {/key}
        {:else if barStructure !== null}
          {#key barStructure.barNumber}
            <StructureInspector
              bar={barStructure}
              {conflict}
              {saving}
              error={saveError}
              onsave={handleStructureSave}
              onaddbar={() => void runOps([{ type: 'bar.add', target: barStructure!.addr }])}
              onrmbar={() => void runOps([{ type: 'bar.rm', target: barStructure!.addr }])}
              onsettext={(beat, text, until) =>
                void runOps([
                  {
                    type: 'text.set',
                    target: `${barStructure!.addr}.beat${beat}`,
                    payload: { text, until: until === null ? null : `bar${until}` },
                  },
                ])}
              onrmtext={(id) => void runOps([{ type: 'text.rm', target: id }])}
              ondeselect={deselect}
              onreload={handleReload}
            />
          {/key}
          {#key `${barStructure.barNumber}:${barSel!.staffIndex}`}
            <NewItem
              barNumber={barStructure.barNumber}
              laneText={laneLabel(score, { staff: barSel!.staffIndex + 1, voice: activeLane.voice })}
              seedPitch={seedPitchFor(staffClef(score, barSel!.staffIndex + 1) ?? 'treble')}
              {saving}
              beatValue={score.meta.time.beatValue}
              onnew={(item) => handleNewItem(item)}
            />
          {/key}
        {:else}
          <div class="empty-row">
            <p class="inspector-empty">Nothing selected</p>
            <InfoTip label="What can be selected">
              <p>Click a note or a rest to edit it, a bar or its barline to set its structure, or the band above a bar to add a chord.</p>
            </InfoTip>
            {#if editable}
              <button
                type="button"
                class="add-bar"
                aria-label="Add a bar at the end"
                title="Add a bar at the end"
                disabled={saving}
                onclick={() => void runOps([{ type: 'bar.add' }])}
              >
                + Bar
              </button>
              <button
                type="button"
                class="add-bar"
                aria-label="Remove the last bar"
                title="Remove the last bar (only an empty one)"
                disabled={saving || (score?.bars.length ?? 0) < 2}
                onclick={() => void runOps([{ type: 'bar.rm', target: `bar${score?.bars.length ?? 1}` }])}
              >
                − Bar
              </button>
            {/if}
          </div>
        {/if}
      </div>

      <div class="rail-scroll">
      <!-- Deliberately not repeating `style` here — it is printed on the page, two centimetres
           away. The rail carries what the page cannot say. -->
      <div class="facts">
        <p class="facts-line">
          <span>{displayKey(formatKeySignature(score.meta.key))}</span>
          <span>{score.meta.time.beats}/{score.meta.time.beatValue}</span>
          <span>{bars} {bars === 1 ? 'bar' : 'bars'}</span>
        </p>
        <InfoTip label="About this chart">
          <dl>
            <dt>pages</dt>
            <dd>{pages.length} · {paperLabel(paper)}</dd>
            <dt>version</dt>
            <dd>v{version}</dd>
            <dt>updated</dt>
            <dd>{absoluteTime(updatedAt)}</dd>
            <dt>id</dt>
            <dd>{score.id}</dd>
          </dl>
        </InfoTip>
      </div>

      {#if (review !== null && review.anythingFlagged) || (review !== null && review.showNoSectionsAdvisory)}
        <div class="group">
          <!-- A drafted import is something to review, so it keeps its heading and its alarm. A chart someone is typing is
               allowed to have a short bar for a while (a pickup, a bar half done): that gets a quiet line (SIB2-334). -->
          {#if hasSource}<h3>Review</h3>{/if}
          {#if review !== null && review.anythingFlagged}
            <!-- The wording is the model's, not this component's: `reviewSummary` is what the text
                 projection prints too, so the two surfaces cannot describe a chart in two vocabularies.
                 `anythingFlagged` is the model's single answer (KAN-597). Nothing flagged says nothing. -->
            <div class="review-flag" class:quiet={!hasSource}>
              <span class="bang">{hasSource ? '!' : '·'}</span>{review.meterNote ?? NEEDS_REVIEW}
              {#if review.invalidBars.length > 0}
                <span class="bars">{formatBarRanges(review.invalidBars)}</span>
              {/if}
            </div>
          {/if}
          <!-- A layout advisory, not a review flag (V14, ADR-0015, ADR-0013/0019): never a `!`. The
               surface names it; the sentence, the model's single answer (also the text projection's),
               is one interaction away. -->
          {#if review !== null && review.showNoSectionsAdvisory}
            <div class="review-advisory">
              <span>No sections</span>
              <InfoTip label="About sections">
                <p>{NO_SECTIONS_ADVISORY}</p>
              </InfoTip>
            </div>
          {/if}
        </div>
      {/if}

      <!-- Everything that sets up the chart or its page lives behind one heading (SIB2-328): nothing here is needed to write a chart. -->
      <RailPanel title="Settings" plain>
      <h2 class="rail-group">Chart</h2>

      <RailPanel title="Transpose">
        {#snippet info()}
          <p>Changes the chart's concert key — the melody and chords move together. A logged, undoable edit, not a view: the version bumps.</p>
        {/snippet}
        <div class="transpose-row">
          <select
            class="key-select"
            aria-label="Transpose to key"
            value={transposeIndex}
            onchange={(event) => (transposeIndex = Number((event.currentTarget as HTMLSelectElement).value))}
          >
            {#each TARGET_KEYS as option, index (option.label)}
              <option value={index}>{option.label}</option>
            {/each}
          </select>
          <button
            type="button"
            class="transpose-btn"
            disabled={saving || transposeIndex === currentKeyIndex}
            onclick={handleTranspose}
          >
            {saving ? 'Working…' : 'Transpose'}
          </button>
        </div>
      </RailPanel>

      {#if editable}
        <RailPanel title="Staves and voices" open>
          {#snippet info()}
            <p>
              The active staff and voice are where a new note lands; pick them here or click the sheet. Keys 1 to 4 pick a voice of
              the active staff. Every change is a logged, undoable edit (<code>part|staff|voice add|rm</code>,
              <code>clef set</code>, <code>instrument set</code>). A clef change at a bar is stored; the engraving draws each
              staff's opening clef for now.
            </p>
          {/snippet}
          <StaffPanel
            {score}
            lane={activeLane}
            barNumber={barSel?.barNumber ?? null}
            {saving}
            error={chordSelection === null && selection === null && barStructure === null ? saveError : null}
            onops={runOps}
            onlane={(next) => (laneChoice = next)}
          />
        </RailPanel>
      {/if}

      <RailPanel title="Title block">
        {#snippet info()}
          <p>Printed above the first system. A logged, undoable edit (<code>meta set --title --subtitle --composer --arranger --style</code>).</p>
        {/snippet}
        <input class="meta-input" aria-label="Title" placeholder="Title" bind:value={titleDraft} />
        <input class="meta-input" aria-label="Subtitle" placeholder="Subtitle" bind:value={subtitleDraft} />
        <textarea class="meta-input" aria-label="Composer" placeholder="Composer (one per line)" rows="2" bind:value={composerDraft}></textarea>
        <input class="meta-input" aria-label="Arranger" placeholder="Arranger" bind:value={arrangerDraft} />
        <input class="meta-input" aria-label="Style or tempo" placeholder="Style or tempo, e.g. Medium swing" bind:value={styleDraft} />
        <button type="button" class="transpose-btn" disabled={saving || !titleBlockDirty} onclick={handleTitleBlockSave}>
          {saving ? 'Working…' : 'Set title block'}
        </button>
      </RailPanel>

      <RailPanel title="Tempo">
        {#snippet info()}
          <p>A metronome mark above the first bar; notation only, nothing plays. A logged, undoable edit (<code>meta set --tempo</code>).</p>
        {/snippet}
        <div class="transpose-row">
          <select class="key-select" aria-label="Tempo beat unit" bind:value={tempoUnit}>
            <option value="4">quarter =</option>
            <option value="4.">dotted quarter =</option>
            <option value="2">half =</option>
            <option value="8">eighth =</option>
            <option value="1">whole =</option>
          </select>
          <input
            class="key-select"
            type="number"
            min="20"
            max="400"
            aria-label="Beats per minute"
            bind:value={tempoBpm}
          />
        </div>
        <div class="transpose-row">
          <button type="button" class="transpose-btn" disabled={saving || tempoBpm === ''} onclick={handleTempoSave}>
            {saving ? 'Working…' : 'Set tempo'}
          </button>
          <button type="button" class="transpose-btn" disabled={saving || score.meta.tempo === undefined} onclick={handleTempoRemove}>
            Remove
          </button>
        </div>
      </RailPanel>

      <RailPanel title="Clef and key">
        {#snippet info()}
          <p>Later systems without them get the room back. A logged, undoable edit (<code>meta set --signature-policy</code>).</p>
        {/snippet}
        <select
          class="part-select"
          aria-label="Where clef and key signature are drawn"
          value={score.meta.signaturePolicy ?? 'every'}
          disabled={saving}
          onchange={(event) => void handleSignaturePolicy((event.currentTarget as HTMLSelectElement).value as 'every' | 'first' | 'page')}
        >
          <option value="every">Every system</option>
          <option value="first">First system only</option>
          <option value="page">First system of each page</option>
        </select>
      </RailPanel>

      <RailPanel title="Chord symbols">
        {#snippet info()}
          <p>How this chart prints its chords; the chord text is unchanged. A logged, undoable edit (<code>meta set --chord-style</code>).</p>
        {/snippet}
        <select
          class="key-select"
          aria-label="Print chords as"
          disabled={saving}
          value={score?.meta.chordStyle ?? 'standard'}
          onchange={handleChordStyle}
        >
          <option value="standard">Δ · m7 · ø (standard)</option>
          <option value="dash">Δ · -7 · -7♭5</option>
          <option value="words">maj7 · min7 · m7♭5</option>
          <option value="real-book">MA7 · MI7 · MI7♭5</option>
          <option value="nashville">1 · 2m7 · ♭3 (Nashville numbers)</option>
          <option value="roman">I · ii7 · ♭III (Roman numerals)</option>
        </select>
        <label class="control-note"
          ><input
            type="checkbox"
            aria-label="Print guitar chord diagrams"
            checked={score?.meta.chordDiagrams === true}
            disabled={saving}
            onchange={(event) => void handleChordDiagrams((event.currentTarget as HTMLInputElement).checked)}
          /> Guitar chord diagrams</label>
      </RailPanel>

      <h2 class="rail-group">Page</h2>

      <RailPanel title="Bars per line">
        {#snippet info()}
          <p>Where one line should end instead, click a bar and set its line break. A logged, undoable edit (<code>meta set --bars-per-system</code>, <code>break set</code>).</p>
        {/snippet}
        <select
          class="part-select"
          aria-label="Bars per line"
          value={score.meta.barsPerSystem ?? 4}
          disabled={saving}
          onchange={(event) => void handleBarsPerSystem(Number((event.currentTarget as HTMLSelectElement).value))}
        >
          {#each [1, 2, 3, 4, 5, 6, 7, 8] as count (count)}
            <option value={count}>{count}{count === 4 ? ' (the grid)' : ''}</option>
          {/each}
        </select>
      </RailPanel>

      <RailPanel title="Layout">
        {#snippet info()}
          <p>For a chart of several staves. A logged, undoable edit (<code>meta set --layout</code>). Instrument names print in full on the first line and short after (<code>meta set --instrument-names</code>).</p>
        {/snippet}
        <select
          class="part-select"
          aria-label="How systems are broken"
          value={score.meta.layout ?? 'lead-sheet'}
          disabled={saving}
          onchange={(event) => void handleLayout((event.currentTarget as HTMLSelectElement).value as 'lead-sheet' | 'score')}
        >
          <option value="lead-sheet">Lead sheet (four bars to a line)</option>
          <option value="score">Score (lines break by width)</option>
        </select>
        <label class="control-note"
          ><input
            type="checkbox"
            aria-label="Print instrument names"
            checked={score.meta.showInstrumentNames === true}
            disabled={saving}
            onchange={(event) => void handleInstrumentNames((event.currentTarget as HTMLInputElement).checked)}
          /> Print instrument names</label>
      </RailPanel>

      <RailPanel title="Page setup">
        {#snippet info()}
          <p>The whole page scales with the staff size, text included. Blank is the default. A logged, undoable edit (<code>page set</code>).</p>
        {/snippet}
        <PageSetupPanel {score} {saving} onops={runOps} />
      </RailPanel>

      <RailPanel title="Footer">
        {#snippet info()}
          <p>A copyright or credit line in the bottom margin, wrapped to fit. A logged, undoable edit (<code>meta set --footer</code>).</p>
        {/snippet}
        <textarea
          class="footer-text"
          aria-label="Page footer text"
          rows="3"
          maxlength="500"
          placeholder="© 2026 … · lead sheet by …"
          bind:value={footerDraft}
        ></textarea>
        <div class="transpose-row">
          <select class="key-select" aria-label="Pages carrying the footer" bind:value={footerPagesDraft}>
            <option value="all">Every page</option>
            <option value="first">First page</option>
            <option value="last">Last page</option>
          </select>
          <button type="button" class="transpose-btn" disabled={saving || !footerDirty} onclick={handleFooterSave}>
            {saving ? 'Working…' : 'Set footer'}
          </button>
        </div>
      </RailPanel>

      <RailPanel title="Face">
        {#snippet info()}
          <p>Bravura, engraved · Petaluma, the handwritten Real Book face. The face is chosen per render, not per chart.</p>
        {/snippet}
        <SegmentedControl
          label="Music face"
          options={FONTS}
          value={font}
          onselect={(chosen) => (font = chosen)}
        />
      </RailPanel>

      <RailPanel title="Paper">
        {#snippet info()}
          <p>Paper changes the line breaks, so the page above changes with it.</p>
        {/snippet}
        <SegmentedControl
          label="Paper size"
          options={PAPERS}
          value={paper}
          display={paperLabel}
          onselect={(chosen) => (paper = chosen)}
        />
      </RailPanel>

      <RailPanel title="Page numbers">
        {#snippet info()}
          <p>Printed in the margin of every page of the PDF. Off by default; a render choice, not stored in the chart.</p>
        {/snippet}
        <select
          class="part-select"
          aria-label="Page number position"
          value={numberPosition}
          onchange={(event) => (numberPosition = (event.currentTarget as HTMLSelectElement).value as PageNumberPosition | 'none')}
        >
          <option value="none">None</option>
          {#each NUMBER_POSITIONS as position (position)}
            <option value={position}>{position.replace('-', ' ')}</option>
          {/each}
        </select>
        {#if numberPosition !== 'none'}
          <select
            class="part-select"
            aria-label="Page number format"
            value={numberFormat}
            onchange={(event) => (numberFormat = (event.currentTarget as HTMLSelectElement).value as PageNumberFormat)}
          >
            {#each NUMBER_FORMATS as option (option)}
              <option value={option}>{option === 'n' ? '2' : option === 'page' ? 'Page 2' : 'Page 2 of 3'}</option>
            {/each}
          </select>
          <label class="control-note"><input type="checkbox" bind:checked={numberFirst} /> Number the first page</label>
        {/if}
      </RailPanel>

      <RailPanel title="Bar numbers">
        {#snippet info()}
          <p>Drawn by default. A render choice, not stored in the chart (<code>export --no-bar-numbers</code>).</p>
        {/snippet}
        <label class="control-note"><input type="checkbox" bind:checked={barNumbers} /> Number the bar at the head of each line</label>
      </RailPanel>

      <RailPanel title="Blank staves">
        {#snippet info()}
          <p>For writing in by hand. Off by default; a render choice, not stored in the chart (<code>export --blank-staves</code>).</p>
        {/snippet}
        <label class="control-note"><input type="checkbox" bind:checked={blankStaves} /> Fill the rest of the last page with empty staves</label>
      </RailPanel>

      </RailPanel>

      <h2 class="rail-group">Parts</h2>

      {#if hasTransposingPart}
        <RailPanel title="Transposing parts">
        {#snippet info()}
          <p>The print is concert by default. A view, nothing stored (<code>export --written</code>); editing is off while it is on.</p>
        {/snippet}
          <label class="control-note"><input type="checkbox" bind:checked={written} /> Write each at its own written pitch</label>
        </RailPanel>
      {/if}

      <RailPanel title="Part" open plain>
        {#snippet info()}
          <p>A written part for a transposing instrument — a render-time view (ADR-0016). The concert chart is unchanged. A saved view adds a name and its own bars to a line, so one chart prints as several parts (<code>partview set</code>, <code>export --view</code>); nothing is copied.</p>
        {/snippet}
        <select
          class="part-select"
          aria-label="Instrument part"
          value={instrument}
          onchange={(event) => (instrument = (event.currentTarget as HTMLSelectElement).value as ExportInstrument)}
        >
          {#each INSTRUMENTS as option (option.value)}
            <option value={option.value}>{option.label} — {option.hint}</option>
          {/each}
        </select>
        <div class="part-views">
          {#if partViews.length > 0}
            <div class="transpose-row">
              <select class="part-select" aria-label="Saved view" bind:value={activeView}>
                <option value="">No saved view</option>
                {#each partViews as saved (saved.name)}
                  <option value={saved.name}>{saved.name}{saved.barsPerSystem === undefined ? '' : ` · ${saved.barsPerSystem} bars a line`}</option>
                {/each}
              </select>
              {#if view !== null}
                <button type="button" class="transpose-btn" aria-label="Remove part view" disabled={saving} onclick={handleRemovePartView}>Remove</button>
              {/if}
            </div>
          {/if}
          <input
            class="part-select part-name"
            type="text"
            maxlength="40"
            placeholder="Save as part view"
            aria-label="Name of the part view"
            bind:value={viewDraftName}
          />
          <div class="transpose-row">
            <select class="part-select" aria-label="Bars to a line for the part view" bind:value={viewDraftBars}>
              <option value="">Chart's lines</option>
              {#each [1, 2, 3, 4, 5, 6, 7, 8] as count (count)}
                <option value={String(count)}>{count} a line</option>
              {/each}
            </select>
            <button type="button" class="transpose-btn" aria-label="Keep part view" disabled={saving || viewDraftName.trim() === ''} onclick={handleSavePartView}>Keep</button>
          </div>
        </div>
      </RailPanel>

      {#if playChannels.length > 0 && canPlay()}
        <RailPanel title="Mixer">
          {#snippet info()}
            <p>Mute, solo, volume and sound for each part and the chords. A way of listening, kept in this browser for this chart; nothing is stored in the chart. The sounds are synthesised stand-ins, not instrument samples, and a new sound is heard from the next Play.</p>
          {/snippet}
          <ul class="mixer">
            {#each playChannels as channel (channel.id)}
              {@const mine = shownMix[channel.id]}
              {#if mine !== undefined}
                <li class="mix-row" data-channel={channel.id}>
                  <span class="mix-name">{channel.label}</span>
                  <span class="mix-toggles">
                    <button type="button" class="mix-btn" aria-pressed={mine.mute} aria-label={`Mute ${channel.label}`} onclick={() => setChannel(channel.id, { mute: !mine.mute })}>M</button>
                    <button type="button" class="mix-btn" aria-pressed={mine.solo} aria-label={`Solo ${channel.label}`} onclick={() => setChannel(channel.id, { solo: !mine.solo })}>S</button>
                  </span>
                  <input
                    class="mix-volume"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    aria-label={`Volume of ${channel.label}`}
                    value={mine.volume}
                    oninput={(event) => setChannel(channel.id, { volume: Number((event.currentTarget as HTMLInputElement).value) })}
                  />
                  <select
                    class="mix-sound"
                    aria-label={`Sound of ${channel.label}`}
                    value={mine.sound}
                    onchange={(event) => setChannel(channel.id, { sound: (event.currentTarget as HTMLSelectElement).value as ChannelMix['sound'] })}
                  >
                    {#each SOUNDS as sound (sound.id)}
                      <option value={sound.id}>{sound.label}</option>
                    {/each}
                  </select>
                </li>
              {/if}
            {/each}
          </ul>
        </RailPanel>
      {/if}
    </div>
    </aside>

    <!-- The workspace: just the sheet stage for most charts, and the retained scan beside it for one
         that came from an import (V14b, ADR-0019). The `split` class turns the single stage into a
         two-column review, each side its own scroll and its own zoom. -->
    <!-- The one polite live region (SIB2-269): selections, edits and the note-input caret are said here. -->
    <div class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="a11y-status">{liveMessage}</div>
    <div class="workspace" class:split={splitView}>
      {#if splitView && source !== null}
        <SourcePane jobId={source.jobId} imageCount={source.imageCount} />
      {/if}
      <div class="stage" bind:clientWidth={stageWidth} style="--sheet-w: {(SHEET_WIDTH * zoom) / 100}px">
        <div class="stage-inner">
          {#if !editable}
            <!-- A part is a view of the concert score, so editing is off; say so where the sheet is, with the way out (SIB2-332). -->
            <div class="part-banner" role="status">
              <span>Viewing as <b>{view !== null ? view.name : INSTRUMENTS.find((o) => o.value === instrument)?.label}</b> · read-only</span>
              <button type="button" class="stage-toggle" onclick={backToConcert}>Back to concert</button>
            </div>
          {/if}
          <div class="stage-bar">
            <span>
              {pages.length} {pages.length === 1 ? 'page' : 'pages'}
              {#if multiLane}· <span class="lane-status" data-testid="active-lane">{laneLabel(score, activeLane)}</span>{/if}
              {#if clipNote !== null}· <span class="lane-status" data-testid="clip-note">{clipNote}</span>{/if}
              {#if !editable}· <span class="part-flag">{view !== null ? view.name : INSTRUMENTS.find((o) => o.value === instrument)?.label} part</span>{/if}
            </span>
            {#if editable}
              <button
                type="button"
                class="stage-toggle"
                aria-label={undoNote === null ? 'Undo' : `Undo ${undoNote}`}
                title="Undo (Ctrl+Z)"
                disabled={!undoEnabled || saving}
                onclick={() => void runMove('undo')}
              >
                Undo{undoNote === null ? '' : ` ${undoNote}`}
              </button>
              <button
                type="button"
                class="stage-toggle"
                aria-label="Redo"
                title="Redo (Ctrl+Shift+Z)"
                disabled={!canRedoServer || saving}
                onclick={() => void runMove('redo')}
              >
                Redo
              </button>
              <button
                type="button"
                class="stage-toggle"
                aria-pressed={noteInput !== null}
                onclick={() => (noteInput === null ? startNoteInput() : stopNoteInput())}
              >
                Note input
              </button>
              <button
                type="button"
                class="stage-toggle"
                aria-pressed={chordMode}
                onclick={() => (chordMode ? stopChordEntry() : startChordEntry())}
              >
                Chords
              </button>
            {/if}
            <button type="button" class="stage-toggle" aria-label="Keyboard shortcuts" onclick={() => (showShortcuts = true)}>?</button>
            <!-- The scan toggle lives here — always visible, so it can bring the scan back after it is
                 hidden (the pane itself is gone then). Shown only for a chart that has a scan. -->
            {#if hasSource}
              <button
                type="button"
                class="scan-toggle"
                aria-pressed={showSource}
                onclick={() => (showSource = !showSource)}
              >
                {showSource ? 'Hide scan' : 'Show scan'}
              </button>
              <!-- Re-parse (V14e): re-run OMR on the kept scans into a NEW draft. Shown only for a
                   source-bearing chart, beside the scan toggle. The engine selector is optional — the
                   worker's default until the reader picks one (heuristic on a small host, oemer where
                   RAM allows). -->
              <div class="reparse" role="group" aria-label="Re-parse">
                <select
                  class="reparse-engine"
                  aria-label="Recognition engine"
                  bind:value={reparseEngine}
                  disabled={reparsing}
                >
                  <option value="">default engine</option>
                  {#each REPARSE_ENGINES as engine (engine.value)}
                    <option value={engine.value}>{engine.label}</option>
                  {/each}
                </select>
                <button type="button" class="reparse-btn" disabled={reparsing} onclick={handleReparse}>
                  {reparsing ? 'Re-parsing…' : 'Re-parse'}
                </button>
                {#if reparseError !== null}
                  <span class="reparse-error" role="alert">{reparseError}</span>
                {/if}
              </div>
            {/if}
            {#if resplittable}
              <div class="reparse" role="group" aria-label="Re-split the hands">
                <input class="reparse-engine" aria-label="Split point for the hands" placeholder="C4" bind:value={resplitText} disabled={reparsing} />
                <button type="button" class="reparse-btn" disabled={reparsing} onclick={handleResplit}>
                  {reparsing ? 'Re-splitting…' : 'Re-split hands'}
                </button>
                {#if reparseError !== null}
                  <span class="reparse-error" role="alert">{reparseError}</span>
                {/if}
              </div>
            {/if}
            {#if canPlay()}
              <button type="button" class="play-btn" aria-pressed={playing} onclick={togglePlay}>
                {playing ? 'Stop' : 'Play'}
              </button>
            {/if}
            <details class="export-menu" bind:this={exportMenu}>
              <summary class="stage-toggle export-summary">Export</summary>
              <div class="export-panel">
                <span class="export-head"><span>Export</span><InfoTip label="About this export">
          {#if format === 'pdf'}
            <p>The printable page, at the chosen paper and face (<code>export --pdf</code>).</p>
          {:else if format === 'svg'}
            <p>The browser's own drawing as SVG, one file per page (<code>export --svg</code>). Pick the page above.</p>
          {:else if format === 'midi'}
            <p>A Standard MIDI File (<code>export --midi</code>): the melody and the comped chords, repeats unfolded and ties joined. Like MusicXML it ignores paper and face.</p>
          {:else if format === 'musicxml'}
            <p>MusicXML is a codec at the edges (ADR-0004) — lossy in known ways, and it ignores the paper and face, which are page choices. A transposing part exports transposed.</p>
          {/if}
        </InfoTip></span>
                <SegmentedControl
                  label="Export format"
                  options={FORMATS.map((f) => f.value)}
                  value={format}
                  display={(value) => FORMATS.find((f) => f.value === value)?.label ?? value}
                  onselect={(chosen) => (format = chosen)}
                />
                <a class="export" href={exportUrl(score.id, { format, paper, font, instrument, ...(view === null ? {} : { view: view.name }), pageNumbers, blankStaves, written: written && hasTransposingPart, barNumbers, page: Math.min(svgPage, pages.length) })} download>
                  Export {editable
                    ? formatLabel
                    : view !== null
                      ? `${view.name} part`
                      : `${INSTRUMENTS.find((o) => o.value === instrument)?.label} part`}
                </a>
                {#if format === 'svg' && pages.length > 1}
                  <!-- One SVG per page, like `export --svg`: say which page the link downloads rather than silently giving page 1. -->
                  <select
                    class="part-select"
                    aria-label="SVG page to export"
                    value={String(Math.min(svgPage, pages.length))}
                    onchange={(event) => (svgPage = Number((event.currentTarget as HTMLSelectElement).value))}
                  >
                    {#each pages as _, at (at)}
                      <option value={String(at + 1)}>Page {at + 1} of {pages.length}</option>
                    {/each}
                  </select>
                {/if}
              </div>
            </details>
            <button type="button" class="stage-toggle rail-hide" aria-pressed={railHidden} onclick={() => (railHidden = !railHidden)}>
              {railHidden ? 'Show panel' : 'Hide panel'}
            </button>
            <div class="zoom" role="group" aria-label="Zoom">
              <button
                aria-label="Zoom out"
                disabled={zoom <= ZOOM_MIN}
                onclick={() => stepZoom(-ZOOM_STEP)}>−</button
              >
              <span class="val">{zoom}%</span>
              <button
                aria-label="Zoom in"
                disabled={zoom >= ZOOM_MAX}
                onclick={() => stepZoom(ZOOM_STEP)}>+</button
              >
              <button type="button" class="fit" aria-pressed={fitting} onclick={() => (fitting = true)}>Fit</button>
            </div>
          </div>
          {#if noteInput !== null && inputCtx !== null && score !== null}
            <NoteInputPanel
              where={caretLabel(noteInput.caret, score.meta.time)}
              laneText={multiLane ? laneLabel(score, noteInput.caret.lane) : null}
              value={noteInput.duration.value}
              dots={noteInput.duration.dots}
              pendingAlter={noteInput.alter}
              tieNext={noteInput.tieNext}
              atEnd={noteInput.atEnd}
              voices={inputCtx.voices(noteInput.caret.lane.staff)}
              voice={noteInput.caret.lane.voice}
              message={inputMessage}
              error={saveError}
              {saving}
              onaction={dispatchInput}
            />
          {/if}
          {#if pickedIds.length > 1}
            <div class="stage-tool">
              <SelectionPanel
                count={pickedIds.length}
                notes={pickedNotes}
                staves={moveTargets2}
                {saving}
                error={saveError}
                onedit={(edit) => void handleSelectionEdit(edit)}
                hasClip={clipHeld}
                oncopy={() => void handleCopy(false)}
                oncut={() => void handleCopy(true)}
                onduplicate={() => void handleDuplicate()}
                onpaste={() => void handlePaste()}
                onclear={deselect}
              />
            </div>
          {/if}
          <div class="sheet-scroll">
          <SheetStack
            {pages}
            title={displayTitle(score.meta.title)}
            {projection}
            caret={caretOverlay}
            selection={selectionOverlay}
            rangeSelection={rangeOverlay}
            multiSelection={pickedOverlays}
            chordSelection={chordOverlay}
            barSelection={barOverlay}
            playhead={playOverlay}
            addHint={hoverSlot}
            hoverItem={hoverItem}
            onselect={handleSheetClick}
            onhover={handleSheetHover}
            ondragstart={handleDragStart}
            ondragmove={handleDragMove}
            ondragend={handleDragEnd}
            {dragPreview}
          />
          </div>
        </div>
      </div>
    </div>
  {#if showShortcuts}
    <ShortcutsOverlay onclose={() => (showShortcuts = false)} />
  {/if}
  </section>
{/if}

<style>
  /* Same surface the library's own failure sits on, so a stopped server looks the same wherever
     you were standing when it stopped. */
  .failure {
    max-width: 920px;
    margin: 0 auto;
    padding: 0 46px 120px;
    background: var(--panel);
    border-inline: 1px solid var(--rule);
    min-height: calc(100vh - var(--top-h));
  }

  .score.rail-hidden {
    grid-template-columns: 1fr;
  }
  .score.rail-hidden .rail {
    display: none;
  }
  .fit[aria-pressed='true'] {
    color: var(--accent);
  }
  .score {
    display: grid;
    grid-template-columns: var(--rail-w) 1fr;
    align-items: start;
    min-height: calc(100vh - var(--top-h));
  }

  /* SIB2-263: the rail is three stacked regions rather than one long scroll. The title stays put, the
     Selected inspector sits directly under it where a click's result is seen, and only the document-level
     panels beneath scroll. Before this the inspector was the last of fifteen panels, ~4,000 px down. */
  .rail {
    position: sticky;
    top: var(--top-h);
    align-self: start;
    height: calc(100vh - var(--top-h));
    overflow: hidden;
    background: var(--panel);
    border-right: 1px solid var(--rule);
    display: flex;
    flex-direction: column;
  }
  .rail-head {
    flex: none;
    padding: 22px 22px 12px;
  }
  .rail > .rail-selected {
    position: relative;
    border-top: 0;
    flex: none;
    max-height: 60%;
    overflow-y: auto;
    padding: 12px 22px 16px;
    background: var(--panel-2);
    border-bottom: 1px solid var(--rule);
  }
  .rail-group {
    margin: 14px 0 -4px;
    font-family: var(--serif);
    font-size: 17px;
    font-weight: 400;
    color: var(--ink);
  }
  .quote {
    position: absolute;
    top: 9px;
    right: 22px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .quote-btn {
    font: inherit;
    font-size: 12px;
    padding: 3px 9px;
    border: 1px solid var(--rule);
    border-radius: 5px;
    background: transparent;
    color: var(--ink-soft);
    cursor: pointer;
  }
  .quote-btn:hover {
    color: var(--accent);
    border-color: var(--accent);
  }
  .quote-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .rail-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 20px 22px 40px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .rail-title {
    font-family: var(--serif);
    font-size: 24px;
    line-height: 1.15;
    margin: 0;
    font-weight: 400;
    text-wrap: balance;
  }
  .rail-title.untitled {
    font-style: italic;
    color: var(--ink-faint);
  }
  .rail-by {
    font-family: var(--serif);
    font-style: italic;
    font-size: 15px;
    color: var(--ink-soft);
    margin: 5px 0 0;
  }

  .facts {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .facts-line {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
    margin: 0;
    color: var(--ink);
  }
  .facts-line span + span::before {
    content: '·';
    margin-right: 12px;
    color: var(--ink-faint);
  }

  .group {
    border-top: 1px solid var(--rule);
    padding-top: 15px;
  }
  .group > h3 {
    font-size: 12px;
    letter-spacing: 0.01em;
    text-transform: none;
    color: var(--ink-faint);
    margin: 0 0 10px;
    font-weight: 600;
  }

  /* the review block carries what the engraving cannot say, in the same words
     `sbscore show` prints (ADR-0009) */
  .review-flag {
    background: var(--flag-wash);
    border-left: 2px solid var(--flag);
    padding: 9px 11px;
    font-size: 12px;
    line-height: 1.55;
  }
  .review-flag.quiet {
    background: none;
    border-left: 0;
    padding: 0;
    color: var(--ink-soft);
  }
  .review-flag.quiet .bang {
    color: var(--ink-faint);
    font-weight: 400;
  }
  .review-flag .bang {
    color: var(--flag);
    font-weight: 700;
    margin-right: 6px;
  }
  .review-flag .bars {
    display: block;
    margin-top: 6px;
    color: var(--ink-faint);
    font-size: 12px;
    letter-spacing: 0.03em;
  }
  /* An advisory, not a flag: muted, no alarm wash, and separated from the flag block above so it
     reads as a suggestion about layout rather than something that needs fixing (ADR-0013/0019). */
  .review-advisory {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 8px 0 0;
    color: var(--ink-soft);
    font-size: 12px;
    line-height: 1.55;
  }

  .inspector-empty {
    font-size: 12px;
    color: var(--ink-faint);
    line-height: 1.6;
    margin: 0;
    margin-right: auto;
  }
  .empty-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .add-bar {
    margin: 0;
    font: inherit;
    font-size: 12.5px;
    border-radius: 6px;
    padding: 6px 12px;
    cursor: pointer;
    border: 1px solid var(--rule);
    background: transparent;
    color: var(--ink-soft);
  }
  .add-bar:hover:not(:disabled) {
    color: var(--ink);
    border-color: var(--ink-faint);
  }

  .control-note {
    font-size: 12px;
    color: var(--ink-faint);
    line-height: 1.5;
    margin: 0;
  }

  /* Transpose (V6e). A key picker and a committing button — deliberately not a segmented control,
     because it is an action that writes, not a render toggle you flip and forget. */
  .footer-text {
    width: 100%;
    box-sizing: border-box;
    background: var(--panel-2);
    border: 1px solid var(--rule);
    color: var(--ink);
    padding: 7px 9px;
    font-family: var(--ui);
    font-size: 12px;
    resize: vertical;
    margin-bottom: 8px;
  }
  .meta-input {
    width: 100%;
    box-sizing: border-box;
    background: var(--panel-2);
    border: 1px solid var(--rule);
    color: var(--ink);
    padding: 7px 9px;
    font-size: 12.5px;
    margin-bottom: 8px;
  }
  .meta-input:focus,
  .footer-text:focus {
    border-color: var(--accent);
    outline: none;
  }
  .transpose-row {
    display: flex;
    gap: 8px;
  }
  .key-select,
  .part-views {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 8px;
  }
  .part-select {
    flex: 1;
    min-width: 0;
    /* A select is as wide as its longest option; inside the rail it must not run past the rail's edge (SIB2-276). */
    max-width: 100%;
    box-sizing: border-box;
    text-overflow: ellipsis;
    background: var(--panel-2);
    border: 1px solid var(--rule);
    color: var(--ink);
    padding: 7px 9px;
    font-family: var(--ui);
    font-size: 12px;
    cursor: pointer;
  }
  .key-select:focus,
  .part-select:focus {
    border-color: var(--accent);
    outline: none;
  }
  .transpose-btn {
    background: var(--accent);
    color: var(--on-accent);
    border: 0;
    padding: 7px 12px;
    font-size: 12px;
    letter-spacing: 0.01em;
    text-transform: none;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .transpose-btn:hover:not(:disabled) {
    filter: brightness(1.08);
  }
  .transpose-btn:disabled {
    background: var(--panel-2);
    color: var(--ink-faint);
    border: 1px solid var(--rule);
    cursor: default;
  }

  .part-flag {
    color: var(--flag);
    font-weight: 600;
  }
  .lane-status {
    color: var(--ink-soft);
    font-weight: 600;
  }

  .export {
    display: block;
    width: 100%;
    text-align: center;
    background: var(--accent);
    border: 0;
    padding: 10px 14px;
    /* Below the format toggle now (V8e); the toggle takes the slot the h3's margin used to give. */
    margin-top: 12px;
    cursor: pointer;
    font-size: 12px;
    letter-spacing: 0.01em;
    text-transform: none;
    font-weight: 600;
    color: var(--on-accent);
    text-decoration: none;
  }
  .export:hover {
    filter: brightness(1.08);
  }


  /* The right-hand area. For most charts it is just the stage and behaves exactly as before (the
     page body scrolls). For a chart with its scan shown (V14b) it becomes a two-column review: the
     `SourcePane` and the stage side by side, each filling the viewport height and scrolling on its
     own — the two panes read against each other, so neither may scroll or zoom the other. */
  .workspace {
    min-width: 0;
  }
  .workspace.split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    height: calc(100vh - var(--top-h));
  }
  .workspace.split :global(.source-pane) {
    height: 100%;
    border-right: 1px solid var(--rule);
  }
  /* In the split, the stage scrolls inside its own column instead of the body — so the scan column
     and the sheet column move independently (ADR-0019: both scrollable). */
  .workspace.split .stage {
    height: 100%;
    overflow-y: auto;
    padding-top: 22px;
  }

  /* The scan toggle in the stage bar: a quiet text button, since it flips a view and writes nothing. */
  .scan-toggle,
  .stage-toggle {
    background: none;
    border: 1px solid var(--rule);
    color: var(--ink-soft);
    padding: 4px 10px;
    font-size: 12px;
    letter-spacing: 0.01em;
    cursor: pointer;
    text-transform: none;
  }
  .scan-toggle:hover,
  .stage-toggle:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .stage-toggle:hover {
    color: var(--accent);
    border-color: var(--accent);
  }
  .scan-toggle[aria-pressed='true'],
  .stage-toggle[aria-pressed='true'] {
    color: var(--accent);
    border-color: var(--accent);
  }

  /* Re-parse (V14e): the engine picker and its trigger, styled to sit beside the scan toggle. */
  .reparse {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .reparse-engine {
    background: none;
    border: 1px solid var(--rule);
    color: var(--ink-soft);
    padding: 3px 6px;
    font-size: 12px;
    cursor: pointer;
  }
  .reparse-btn {
    background: none;
    border: 1px solid var(--rule);
    color: var(--ink-soft);
    padding: 4px 10px;
    font-size: 12px;
    letter-spacing: 0.01em;
    cursor: pointer;
    text-transform: none;
  }
  .reparse-btn:hover:not(:disabled) {
    color: var(--accent);
    border-color: var(--accent);
  }
  .reparse-btn:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .reparse-error {
    color: var(--danger, #b00020);
    font-size: 12px;
    max-width: 22ch;
  }

  /* The stage scrolls sideways rather than the page body, so zooming past the window width is a
     document-viewer scroll and never a broken layout. */
  .stage {
    --sheet-w: 780px;
    padding: 34px 34px 110px;
    min-width: 0;
    /* clip, not auto: a scroll container here would swallow the sticky bars (SIB2-331). A wide sheet scrolls in .sheet-scroll. */
    overflow-x: clip;
  }

  .stage-inner {
    width: 100%;
    margin-inline: auto;
  }
  .sheet-scroll {
    overflow-x: auto;
  }
  .sheet-scroll :global(.sheets) {
    min-width: max-content;
  }

  /* A toolbar that rides above the sheet while something is selected, so its buttons are never scrolled away. */
  .stage-tool {
    position: sticky;
    top: var(--top-h);
    z-index: 5;
    width: 100%;
    box-sizing: border-box;
    margin-bottom: 18px;
    padding: 10px 14px;
    background: var(--panel);
    border: 1px solid var(--rule);
    border-radius: 8px;
    box-shadow: var(--sheet-shadow);
    letter-spacing: normal;
  }
  .export-menu {
    position: relative;
  }
  .export-summary {
    list-style: none;
  }
  .export-summary::-webkit-details-marker {
    display: none;
  }
  .export-panel {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 30;
    width: 260px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    background: var(--panel);
    border: 1px solid var(--rule);
    border-radius: 6px;
    box-shadow: 0 8px 22px rgb(0 0 0 / 14%);
  }
  .export-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 600;
  }
  .part-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 10px;
    padding: 8px 12px;
    background: var(--panel-2);
    border: 1px solid var(--rule);
    border-left: 3px solid var(--accent);
    font-size: 13px;
    color: var(--ink);
  }
  .part-name {
    cursor: text;
  }
  .stage-bar {
    width: 100%;
    flex-wrap: wrap;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 14px;
    margin-bottom: 18px;
    font-size: 12px;
    color: var(--ink-faint);
    letter-spacing: 0.01em;
  }
  .mixer {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .mix-row {
    display: grid;
    grid-template-columns: 1fr auto;
    grid-template-areas: 'name toggles' 'volume volume' 'sound sound';
    gap: 4px 8px;
    align-items: center;
  }
  .mix-name {
    grid-area: name;
    font-size: 13px;
    color: var(--ink);
  }
  .mix-toggles {
    grid-area: toggles;
    display: flex;
    gap: 3px;
  }
  .mix-btn {
    width: 24px;
    height: 22px;
    padding: 0;
    font: inherit;
    font-family: var(--ui);
    font-size: 12px;
    color: var(--ink-soft);
    background: none;
    border: 1px solid var(--rule);
    border-radius: 3px;
    cursor: pointer;
  }
  .mix-btn[aria-pressed='true'] {
    color: var(--paper);
    background: var(--accent);
    border-color: var(--accent);
  }
  .mix-volume {
    grid-area: volume;
    width: 100%;
    accent-color: var(--accent);
  }
  .mix-sound {
    grid-area: sound;
    font: inherit;
    font-size: 12px;
  }
  .play-btn {
    background: none;
    border: 1px solid var(--rule);
    height: 24px;
    padding: 0 12px;
    cursor: pointer;
    color: var(--ink-soft);
  }
  .play-btn:hover,
  .play-btn[aria-pressed='true'] {
    color: var(--accent);
    border-color: var(--accent);
  }
  .zoom {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .zoom button {
    background: none;
    border: 1px solid var(--rule);
    width: 26px;
    height: 24px;
    cursor: pointer;
    color: var(--ink-soft);
    line-height: 1;
  }
  .zoom button:hover:not(:disabled) {
    color: var(--accent);
    border-color: var(--accent);
  }
  .zoom button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .zoom .val {
    min-width: 46px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }

  /* The drawer's handle exists only on a phone. */
  .rail-toggle {
    display: none;
  }

  @media (max-width: 900px) {
    /* The Export panel hangs under its button, which is mid-bar here: a bottom sheet instead, so none of it leaves the screen (SIB2-340). */
    .export-menu {
      position: static;
    }
    .export-panel {
      position: fixed;
      inset: auto 8px 8px 8px;
      top: auto;
      width: auto;
      z-index: 40;
    }
    .rail-hide {
      display: none;
    }
    .score {
      grid-template-columns: 1fr;
    }
    /* SIB2-267: the sheet comes first and the rail is a bottom drawer. Shut, only the handle shows; open, it is at
       most half the screen, so the sheet above it can still be tapped. Every tap target inside is 40px or more. */
    .rail {
      position: fixed;
      inset: auto 0 0 0;
      top: auto;
      height: auto;
      max-height: 52vh;
      z-index: 25;
      border-right: 0;
      border-top: 1px solid var(--rule);
      box-shadow: 0 -6px 18px rgb(0 0 0 / 14%);
    }
    .rail:not(.open) > :not(.rail-toggle) {
      display: none;
    }
    .rail-toggle {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      flex: none;
      min-height: 48px;
      border: 0;
      background: var(--panel);
      color: var(--ink-soft);
      font-family: var(--ui);
      font-size: 12px;
      letter-spacing: 0.01em;
      text-transform: none;
      cursor: pointer;
    }
    .grip {
      width: 28px;
      height: 4px;
      border-radius: 2px;
      background: var(--rule);
    }
    .rail > .rail-selected {
      max-height: 34vh;
    }
    /* The chart's title is already in the top bar. */
    .rail-head {
      display: none;
    }
    /* Room to scroll the end of the sheet clear of an open drawer. */
    .score.rail-open .stage {
      padding-bottom: 56vh;
    }
    .rail :global(button),
    .rail :global(select),
    .rail :global(input:not([type='checkbox']):not([type='radio'])),
    .rail :global(summary) {
      min-height: 40px;
    }
    .rail :global(button) {
      min-width: 40px;
    }
    .zoom button {
      width: 40px;
      height: 40px;
    }
    .stage {
      padding: 22px 14px 150px;
    }
    /* Too narrow for two columns: stack the scan above the sheet, each scrolling on its own, and let
       the body scroll again rather than pinning both to the viewport height. */
    .workspace.split {
      grid-template-columns: 1fr;
      height: auto;
    }
    .workspace.split :global(.source-pane) {
      height: 70vh;
      border-right: 0;
      border-bottom: 1px solid var(--rule);
    }
    .workspace.split .stage {
      height: auto;
      overflow-y: visible;
    }
  }
</style>
