import type { KeyLike } from './note-input.js';

/**
 * The score view's keyboard map, in one place (SIB2-268).
 *
 * Two readers share this file and so cannot drift apart: `ScoreView.svelte` asks `chartActionFor` which action a key
 * means (and switches on it), and the `?` overlay (`ShortcutsOverlay.svelte`) prints `SHORTCUT_GROUPS`, which is built
 * from the same `BINDINGS`. A key that does something has a row here or it does nothing at all. The note-input keys keep
 * their own matcher (`actionForKey` in `note-input.ts`); their overlay rows are `INPUT_ROWS`, and `tests/unit/ui-keymap`
 * runs a sample of each through that matcher so a row cannot describe a key the mode ignores.
 *
 * Not here, because they are not key events: clicks, and copy/cut/paste, which arrive as clipboard events (`CLIPBOARD_ROWS`).
 */

export type ChartAction =
  | 'undo'
  | 'redo'
  | 'help'
  | 'palette'
  | 'select-all'
  | 'select-bar'
  | 'deselect'
  | 'delete'
  | 'next'
  | 'prev'
  | 'next-bar'
  | 'prev-bar'
  | 'up'
  | 'down'
  | 'voice-1'
  | 'voice-2'
  | 'voice-3'
  | 'voice-4'
  | 'note-input'
  | 'chord-entry'
  | 'play';

// ---------------------------------------------------------------------------
// Chords (SIB2-308): a shortcut is a text like `Mod+Shift+Z`, so it can be stored, shown and rebound.
// ---------------------------------------------------------------------------

/** One key with its modifiers. `mod` is Ctrl or ⌘ (the keymap never told them apart). */
export interface Chord {
  /** A letter in upper case, `Space`, or a `KeyboardEvent.key` name (`ArrowRight`, `Delete`, `?`). */
  key: string;
  mod: boolean;
  alt: boolean;
  shift: boolean;
}

const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Alt', 'Shift', 'AltGraph', 'CapsLock', 'OS']);

const canonicalKey = (key: string): string => (key === ' ' ? 'Space' : key.length === 1 ? key.toUpperCase() : key);

/** A printed character that needs Shift to be typed (`?`, `+`): Shift is part of the character, not a modifier to match. */
const impliesShift = (key: string): boolean => key.length === 1 && key.toUpperCase() === key.toLowerCase() && !/\d/.test(key) && key !== ' ';

/** `Mod+Shift+Z` to a chord, or null when it names no key. Case-insensitive; `Ctrl`, `Cmd` and `Meta` all mean Mod. */
export function parseChord(text: string): Chord | null {
  const parts = text.split('+');
  // A literal plus key ends the text with `++`, or is the whole text.
  let key = parts.pop() ?? '';
  if (key === '' && parts.length > 0 && text.endsWith('++')) {
    key = '+';
    parts.pop();
  }
  if (key === '') return null;
  const chord: Chord = { key: canonicalKey(key.toLowerCase() === 'space' ? ' ' : key), mod: false, alt: false, shift: false };
  for (const part of parts) {
    const name = part.toLowerCase();
    if (name === 'mod' || name === 'ctrl' || name === 'cmd' || name === 'meta') chord.mod = true;
    else if (name === 'alt') chord.alt = true;
    else if (name === 'shift') chord.shift = true;
    else return null;
  }
  if (MODIFIER_KEYS.has(chord.key)) return null;
  return chord;
}

/** The canonical text of a chord: `Mod+Alt+Shift+Key`. */
export function chordText(chord: Chord): string {
  return [chord.mod ? 'Mod' : '', chord.alt ? 'Alt' : '', chord.shift ? 'Shift' : '', chord.key].filter((part) => part !== '').join('+');
}

export function chordMatches(chord: Chord, event: KeyLike): boolean {
  if (canonicalKey(event.key) !== chord.key) return false;
  if ((event.ctrlKey || event.metaKey) !== chord.mod || event.altKey !== chord.alt) return false;
  return impliesShift(chord.key) || event.shiftKey === chord.shift;
}

/** The chord a key event is, for capturing a new shortcut; null for a lone modifier press. */
export function chordOfEvent(event: KeyLike): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const key = canonicalKey(event.key);
  return chordText({ key, mod: event.ctrlKey || event.metaKey, alt: event.altKey, shift: event.shiftKey && !impliesShift(key) });
}

const KEY_FACES: Record<string, string> = { ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc' };

/** What the key cap shows: `Mod+Shift+Z` is `Ctrl/⌘ Shift Z`. */
export function formatChord(text: string): string {
  const chord = parseChord(text);
  if (chord === null) return text;
  return [chord.mod ? 'Ctrl/⌘' : '', chord.alt ? 'Alt' : '', chord.shift ? 'Shift' : '', KEY_FACES[chord.key] ?? chord.key].filter((part) => part !== '').join(' ');
}

/** A key event that is exactly this chord, for the tests' samples. */
function eventFor(text: string): KeyLike {
  const chord = parseChord(text)!;
  const letter = chord.key.length === 1 && chord.key !== chord.key.toLowerCase();
  return {
    key: chord.key === 'Space' ? ' ' : letter && !chord.shift ? chord.key.toLowerCase() : chord.key,
    ctrlKey: chord.mod,
    metaKey: false,
    altKey: chord.alt,
    shiftKey: chord.shift,
  };
}

// ---------------------------------------------------------------------------
// The user's overrides, kept in this browser's settings
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'sibei.shortcuts';

let overrides: Partial<Record<ChartAction, string[]>> = {};
let loaded = false;
let storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
const listeners = new Set<() => void>();

function backing(): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (storage !== undefined) return storage;
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null; // blocked storage: the choice lasts until the page does
  }
}

/** Where overrides are kept; tests hand in a fake and reset what was read. Null keeps them in memory only. */
export function useShortcutStorage(next: Pick<Storage, 'getItem' | 'setItem'> | null | undefined): void {
  storage = next;
  loaded = false;
  overrides = {};
  for (const listener of listeners) listener();
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const parsed: unknown = JSON.parse(backing()?.getItem(STORAGE_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return;
    for (const [action, chords] of Object.entries(parsed)) {
      if (!BINDINGS.some((binding) => binding.action === action) || !Array.isArray(chords)) continue;
      const valid = chords.filter((chord): chord is string => typeof chord === 'string' && parseChord(chord) !== null).map((chord) => chordText(parseChord(chord)!));
      overrides[action as ChartAction] = valid;
    }
  } catch {
    // unreadable settings are the defaults
  }
}

function save(): void {
  try {
    backing()?.setItem(STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // blocked storage
  }
  for (const listener of listeners) listener();
}

/** Call `listener` whenever a shortcut changes; returns the unsubscribe. */
export function subscribeShortcuts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The chords an action answers to now: the person's, else the defaults. */
export function chordsOf(action: ChartAction): string[] {
  load();
  const binding = BINDINGS.find((candidate) => candidate.action === action)!;
  return overrides[action] ?? [...binding.defaults];
}

export function isCustomised(action: ChartAction): boolean {
  load();
  return overrides[action] !== undefined;
}

/** The action already using `chord`, other than `except`; null when it is free. */
export function conflictFor(chord: string, except: ChartAction): ChartAction | null {
  const parsed = parseChord(chord);
  if (parsed === null) return null;
  const text = chordText(parsed);
  return BINDINGS.find((binding) => binding.action !== except && chordsOf(binding.action).includes(text))?.action ?? null;
}

export type RebindResult = { ok: true } | { ok: false; reason: string };

/** Give `action` exactly these chords. Refused when one is not a key or another action already has it. */
export function setShortcut(action: ChartAction, chords: readonly string[]): RebindResult {
  load();
  const canonical: string[] = [];
  for (const text of chords) {
    const parsed = parseChord(text);
    if (parsed === null) return { ok: false, reason: `"${text}" is not a key` };
    const chord = chordText(parsed);
    const other = conflictFor(chord, action);
    if (other !== null) return { ok: false, reason: `${formatChord(chord)} already ${BINDINGS.find((b) => b.action === other)!.label.toLowerCase()}` };
    if (!canonical.includes(chord)) canonical.push(chord);
  }
  overrides[action] = canonical;
  save();
  return { ok: true };
}

export function resetShortcut(action: ChartAction): void {
  load();
  delete overrides[action];
  save();
}

export function resetAllShortcuts(): void {
  load();
  overrides = {};
  save();
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

export interface Binding {
  action: ChartAction;
  /** The palette's name for it. */
  label: string;
  /** The chords it has until the person changes them. */
  defaults: readonly string[];
  /** What the overlay prints in the key cap: its chords now. */
  readonly keys: string;
  does: string;
  /** Whether the key still means this while note input is open (the mode claims the rest). */
  inNoteInput: boolean;
  /** Whether a key event is one of its chords now. */
  match: (event: KeyLike) => boolean;
  /** Events that must resolve to this action; the unit test runs them. */
  samples: KeyLike[];
}

function binding(action: ChartAction, label: string, defaults: string[], does: string, inNoteInput: boolean): Binding {
  return {
    action,
    label,
    defaults,
    get keys(): string {
      return chordsOf(action).map(formatChord).join(', ') || 'unbound';
    },
    does,
    inNoteInput,
    match: (event) => chordsOf(action).some((text) => chordMatches(parseChord(text)!, event)),
    samples: defaults.map(eventFor),
  };
}

export const BINDINGS: readonly Binding[] = [
  binding('undo', 'Undo', ['Mod+Z'], 'Undo', true),
  binding('redo', 'Redo', ['Mod+Shift+Z', 'Mod+Y'], 'Redo', true),
  binding('help', 'Show keyboard shortcuts', ['?'], 'This list', true),
  binding('palette', 'Open the command palette', ['Mod+K'], 'Search every command and shortcut', true),
  binding('note-input', 'Start note input', ['N'], 'Start note input (at the selected note or bar)', false),
  binding('chord-entry', 'Enter chords', ['C'], 'Type chord symbols beat by beat: Space next beat, Shift+Tab back, Enter done', false),
  binding('select-bar', 'Pick a bar', ['B'], 'Take the bar of the selected note, then the next bar on each press: the way to a bar\'s section, barlines and endings without a mouse', false),
  binding('play', 'Play or stop', ['Space'], 'Play or stop the chart from the start (repeats unfolded)', false),
  binding('select-all', 'Pick every note of the staff', ['Mod+A'], 'Pick every note and rest of the active staff', false),
  binding('next', 'Go to the next note', ['ArrowRight'], 'Move the selection to the next note or rest in the voice (with none selected: the first)', false),
  binding('prev', 'Go to the previous note', ['ArrowLeft'], 'Move the selection to the previous note or rest in the voice (with none selected: the last)', false),
  binding('next-bar', 'Jump to the next bar', ['Mod+ArrowRight'], 'Jump to the first note of the next bar', false),
  binding('prev-bar', 'Jump to the previous bar', ['Mod+ArrowLeft'], 'Jump to the first note of the previous bar', false),
  binding('up', 'Go to the staff above', ['ArrowUp'], 'Move the selection to the staff above, at the same place in the bar', false),
  binding('down', 'Go to the staff below', ['ArrowDown'], 'Move the selection to the staff below, at the same place in the bar', false),
  binding('delete', 'Delete the selection', ['Delete', 'Backspace'], 'Delete the selected note, rest or chord, or every selected note', false),
  binding('deselect', 'Clear the selection', ['Escape'], 'Clear the selection', false),
  binding('voice-1', 'Choose voice 1', ['1'], 'Choose voice 1 of the active staff (charts with more than one lane)', false),
  binding('voice-2', 'Choose voice 2', ['2'], 'Choose voice 2 of the active staff', false),
  binding('voice-3', 'Choose voice 3', ['3'], 'Choose voice 3 of the active staff', false),
  binding('voice-4', 'Choose voice 4', ['4'], 'Choose voice 4 of the active staff', false),
];

/** The action a key event means in the score view, or null. While note input is open only the bindings flagged for it count. */
export function chartActionFor(event: KeyLike, noteInput: boolean): ChartAction | null {
  for (const binding of BINDINGS) {
    if (noteInput && !binding.inNoteInput) continue;
    if (binding.match(event)) return binding.action;
  }
  return null;
}

export interface ShortcutGroup {
  title: string;
  note?: string;
  /** Keys, what they do, and the action when the keys can be rebound (the overlay's Change button). */
  rows: ReadonlyArray<readonly [string, string, ChartAction?]>;
}

const rowOf = (action: ChartAction): [string, string, ChartAction] => {
  const binding = BINDINGS.find((candidate) => candidate.action === action)!;
  return [binding.keys, binding.does, action];
};

/** Clicks and the clipboard: real controls of the score view that are not key events, so they have no matcher. */
export const CLIPBOARD_ROWS: ReadonlyArray<[string, string]> = [
  ['Click, Shift-click, Ctrl/⌘-click', 'Pick a note, a range of notes, or add one; Shift-click a second bar for a bar range'],
  ['Ctrl/⌘ C, X, V', 'Copy, cut, paste at the selected note or bar (replaces the span it covers)'],
];

function key(name: string, mods: Partial<Pick<KeyLike, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>> = {}): KeyLike {
  return { key: name, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods };
}

/** The note-input rows. Each carries samples for the test that runs them through `actionForKey`. */
export const INPUT_ROWS: ReadonlyArray<{ keys: string; does: string; samples: KeyLike[] }> = [
  { keys: '1 2 3 4 5 6', does: '32nd, 16th, eighth, quarter, half, whole', samples: [key('1'), key('6')] },
  { keys: '.', does: 'Dot the next note', samples: [key('.')] },
  { keys: 'A to G', does: 'Enter that pitch, in the octave nearest the last note, in the key signature', samples: [key('a'), key('g')] },
  { keys: 'Shift + A to G', does: 'Add that pitch above the last note, making a chord', samples: [key('A', { shiftKey: true })] },
  { keys: 'R', does: 'Rest', samples: [key('r')] },
  { keys: '↑ ↓', does: 'Move the last note a step; with Ctrl/⌘, an octave', samples: [key('ArrowUp'), key('ArrowDown', { ctrlKey: true })] },
  { keys: '+ or #  /  -  /  0', does: 'Sharpen, flatten or naturalise the last note (with no note before the caret: the next one)', samples: [key('+'), key('-'), key('0')] },
  { keys: 'T', does: 'Tie the last note to the next', samples: [key('t')] },
  { keys: 'Enter, Space', does: 'Skip forward over a value; at the end of the chart, add a bar', samples: [key('Enter'), key(' ')] },
  { keys: 'Backspace', does: 'Delete the previous note and step back', samples: [key('Backspace')] },
  { keys: '← →', does: 'Move the caret', samples: [key('ArrowLeft'), key('ArrowRight')] },
  { keys: 'Ctrl+Alt+1 to 4', does: 'Switch voice', samples: [{ ...key('1', { ctrlKey: true, altKey: true }), code: 'Digit1' }] },
  { keys: 'Esc', does: 'Leave note input', samples: [key('Escape')] },
];

/** The overlay's groups, printed from the chords in force now. */
export function shortcutGroups(): readonly ShortcutGroup[] {
  return [
    {
      title: 'Anywhere in a chart',
      rows: [rowOf('palette'), rowOf('undo'), rowOf('redo'), rowOf('play'), rowOf('note-input'), rowOf('chord-entry'), rowOf('voice-1'), rowOf('voice-2'), rowOf('voice-3'), rowOf('voice-4'), rowOf('help')],
    },
    {
      title: 'Selecting and editing',
      note: 'Click the sheet or press Tab to focus it, then use the arrow keys. A selected note or rest has its own controls in the rail.',
      rows: [...CLIPBOARD_ROWS.slice(0, 1), rowOf('next'), rowOf('prev'), rowOf('next-bar'), rowOf('prev-bar'), rowOf('up'), rowOf('down'), rowOf('select-all'), rowOf('select-bar'), rowOf('delete'), rowOf('deselect'), ...CLIPBOARD_ROWS.slice(1)],
    },
    {
      title: 'Note input',
      note: 'Inside note input the digits are note values, not voices. Ctrl+Alt+1 to 4 picks the voice instead. These keys belong to the mode and are not rebindable.',
      rows: INPUT_ROWS.map((row): [string, string] => [row.keys, row.does]),
    },
  ];
}
