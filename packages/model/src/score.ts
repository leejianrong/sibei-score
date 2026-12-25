import type { DrumId, NoteheadKind } from './drums.js';

/**
 * The score model. The runtime truth (ADR-0004) — MusicXML is a codec at the edges
 * and never appears here.
 *
 * Framework-free, Node-free plain TypeScript, because this file runs in the browser
 * and on the server (ADR-0005, ADR-0022).
 */

/**
 * Bumped by any change to the document shape, with a forward-only migration (ADR-0028).
 *
 * v2 (V6d) gave `Note` and `Chord` a `spellingPinned` flag, backfilled `false` onto every one
 * written before it — the first real shape change since the first commit. v3 (KAN-610) stopped
 * storing a bar's derivable `metrically-invalid` review reason, dropped from every bar that carried
 * it. v4 (ADR-0041, SIB2-225) moved a bar's notes, rests and tuplets into `parts > staves > per-bar voices`, and its
 * chords and annotations into the `harmony` lane; a `Bar` is now only the global measure grid's entry.
 */
export const SCHEMA_VERSION = 4;

/**
 * An app-owned stable identifier, e.g. `note-17` (ADR-0007). Internal: it does not
 * survive MusicXML export.
 */
export type Id = string;

// ---------------------------------------------------------------------------
// Pitch
// ---------------------------------------------------------------------------

export type Step = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

/** Semitone displacement of a step: -2 double flat through +2 double sharp. */
export type Alter = -2 | -1 | 0 | 1 | 2;

/**
 * A pitch with its spelling made explicit. A score always stores concert pitch
 * (ADR-0016); written pitch exists only at export time.
 */
export interface Pitch {
  step: Step;
  alter: Alter;
  /** Scientific pitch notation: middle C is octave 4. */
  octave: number;
}

export type Mode = 'major' | 'minor';

export interface KeySignature {
  tonic: Step;
  alter: Alter;
  mode: Mode;
}

// ---------------------------------------------------------------------------
// Rhythm
// ---------------------------------------------------------------------------

/** The denominator of a note value: 1 is a whole note, 32 a thirty-second. */
export type NoteValue = 1 | 2 | 4 | 8 | 16 | 32;

export type Dots = 0 | 1 | 2;

export interface Duration {
  value: NoteValue;
  dots: Dots;
}

/** One time signature per chart in both milestones (ADR-0021). */
export interface TimeSignature {
  beats: number;
  beatValue: NoteValue;
}

// ---------------------------------------------------------------------------
// Flags carried by every object
// ---------------------------------------------------------------------------

export type ReviewReason =
  | 'low-confidence'
  | 'unparsed-chord'
  | 'metrically-invalid'
  | 'unrecognised-text';

/**
 * Rendered as highlighting on screen and `!` in the text projection (ADR-0009,
 * ADR-0019). Nothing in v0.1 sets it; the field exists from the first commit so
 * v0.2 needs no migration (ADR-0026).
 */
export interface Review {
  flagged: boolean;
  reasons: ReviewReason[];
}

/** Recognition confidence in [0, 1], or null when nothing measured it. */
export type Confidence = number | null;

// ---------------------------------------------------------------------------
// Bar contents
// ---------------------------------------------------------------------------

/**
 * Whether an accidental is drawn. `auto` derives it from the key signature; `show` always draws it; `hide`
 * never does; `parens` always draws it in parentheses, a cautionary accidental (SIB2-182). Additive: a value
 * an older reader does not know is only ever written by a newer op.
 */
export type AccidentalDisplay = 'auto' | 'show' | 'hide' | 'parens';

/** A tie may start on a note, end on it, or both when it is mid-chain. */
export type TieRole = 'none' | 'start' | 'stop' | 'both';

export interface Note {
  kind: 'note';
  id: Id;
  /** Ticks from the start of the bar. See TICKS_PER_QUARTER. */
  onset: number;
  duration: Duration;
  pitch: Pitch;
  accidental: AccidentalDisplay;
  tie: TieRole;
  /** An explicit spelling that survives transposition (ADR-0017). */
  spellingPinned: boolean;
  /**
   * A fermata (hold) over this note (SIB2-183). Optional-and-absent — `true` or missing, never `false` — so no
   * stored document changes shape and `SCHEMA_VERSION` stays (ADR-0028). Playback length is not modelled.
   */
  fermata?: boolean;
  /** A dynamic marking at this note (SIB2-274), drawn below the staff. Optional-and-absent (ADR-0028). */
  dynamic?: Dynamic;
  /**
   * Lyric syllables sung on this note (SIB2-273), at most one per verse and in verse order. Optional-and-absent, never
   * `[]`, so no stored document changes shape (ADR-0028). A rest carries none; a stacked chord's lyrics are the
   * carrying note's.
   */
  lyrics?: Lyric[];
  /**
   * Staccato, accent and marcato marks (SIB2-179) and the jazz scoop, plop, fall and doit (SIB2-309) on this
   * note, in `ARTICULATIONS` order and without repeats. Optional-and-absent when there are none, so no stored
   * document changes shape (ADR-0028).
   */
  articulations?: Articulation[];
  /**
   * Grace notes played just before this note, in reading order (SIB2-185). They take no time: they are not bar
   * items, so they never reach the bar's metric validity (ADR-0013), onsets or addressing, and they ride with the
   * principal note they belong to. Optional-and-absent when there are none, so no stored document changes shape and
   * `SCHEMA_VERSION` stays (ADR-0028, ADR-0041).
   */
  graces?: GraceNote[];
  /**
   * On a percussion staff, which drum this note strikes (ADR-0041 slice 6, `drums.ts`). `pitch` is then its display
   * pitch, where the drum is written on the five lines. Optional-and-absent on a pitched note, so no stored document
   * changes shape and `SCHEMA_VERSION` stays (ADR-0028); a note on a percussion staff without it is the older
   * one-line staff's unspecified hit.
   */
  drum?: DrumId;
  /** The notehead, when it is not the drum's own (a diamond ride bell, an open hi-hat's circle). Optional-and-absent. */
  head?: NoteheadKind;
  /**
   * The other pitches struck together with this one, sharing its stem, duration, beam position, marks and
   * tuplet (ADR-0041 "As built: stacked chords", SIB2-243). The note's own `pitch` is one member of the chord and
   * these are the rest, so a note with no `stack` is a lone note and **no stored document changes shape**
   * (ADR-0028): optional-and-absent, never `[]`. Members are kept in the order they were added; reading order
   * low to high is `chordTones`. Never set on a percussion note: drums struck together stay voices (slice 6).
   */
  stack?: StackedNote[];
  confidence: Confidence;
  review: Review;
}

/**
 * One more pitch of a stacked chord (see `Note.stack`). It owns what is per-note in notation: its id, pitch,
 * accidental display, tie and spelling pin. Everything per-chord (duration, onset, articulations, fermata, graces,
 * tuplet, review, confidence) lives on the carrying `Note`.
 */
export interface StackedNote {
  id: Id;
  pitch: Pitch;
  accidental: AccidentalDisplay;
  tie: TieRole;
  spellingPinned: boolean;
}

/** The written value of a grace note: an eighth, sixteenth or thirty-second. It sets the flags and beams only. */
export type GraceValue = 8 | 16 | 32;

export const GRACE_VALUES: readonly GraceValue[] = [8, 16, 32];

/**
 * A grace note (SIB2-185). `slashed` is an acciaccatura (the stem struck through); unslashed is an appoggiatura.
 * It carries a pitch and an accidental display like a note, but no onset or duration in the bar.
 */
export interface GraceNote {
  id: Id;
  pitch: Pitch;
  value: GraceValue;
  slashed: boolean;
  accidental: AccidentalDisplay;
}

/** The closed set of dynamic markings (SIB2-274, ADR-0021 amendment), softest to loudest, then the accents. */
export type Dynamic = 'ppp' | 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' | 'fff' | 'sf' | 'sfz' | 'fp' | 'rfz';

export const DYNAMICS: readonly Dynamic[] = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'sf', 'sfz', 'fp', 'rfz'];

/** Where a syllable sits in its word: a whole word, or the start, middle or end of one (MusicXML's `<syllabic>`). */
export type Syllabic = 'single' | 'begin' | 'middle' | 'end';

export const SYLLABICS: readonly Syllabic[] = ['single', 'begin', 'middle', 'end'];

/** Verses a note can carry; a fifth would be a second line of text, not a verse of this song. */
export const MAX_VERSES = 4;

/** The longest syllable. A line of words belongs in a text direction, not under one note. */
export const MAX_LYRIC_LENGTH = 40;

/**
 * One syllable under a note (SIB2-273, ADR-0021 amendment). `begin` and `middle` draw a hyphen to the next syllable of
 * the verse; `extend` draws a line from the syllable on through the notes that follow it, up to the verse's next
 * syllable (a melisma).
 */
export interface Lyric {
  /** 1 to `MAX_VERSES`. */
  verse: number;
  text: string;
  syllabic: Syllabic;
  extend?: true;
}

export type Articulation = 'staccato' | 'accent' | 'marcato' | 'scoop' | 'plop' | 'fall' | 'doit';

/** The marks that stack over or under the notehead, in the order they stack: staccato nearest, marcato furthest. */
export const STACKED_ARTICULATIONS: readonly Articulation[] = ['staccato', 'accent', 'marcato'];

/**
 * The jazz articulations (SIB2-309) that sit beside the head instead: a scoop or plop leads into the note (left),
 * a fall or doit leaves it (right). They take no room above or below, and several can share a note.
 */
export const SIDE_ARTICULATIONS: readonly Articulation[] = ['scoop', 'plop', 'fall', 'doit'];

/** Every articulation, stacked marks first; a note's list is kept in this order. */
export const ARTICULATIONS: readonly Articulation[] = [...STACKED_ARTICULATIONS, ...SIDE_ARTICULATIONS];

/** A first-class object, not an implied gap — metric validity depends on it (ADR-0013). */
export interface Rest {
  kind: 'rest';
  id: Id;
  onset: number;
  duration: Duration;
  /** A fermata over this rest (SIB2-183); optional-and-absent like a note's. */
  fermata?: boolean;
  /** A dynamic marking at this rest (SIB2-274); optional-and-absent like a note's. */
  dynamic?: Dynamic;
  confidence: Confidence;
  review: Review;
}

export type BarItem = Note | Rest;

/** Triplet brackets are the supported case (ADR-0021); the ratio is general. */
export interface Tuplet {
  id: Id;
  /** Notes written, e.g. 3 for a triplet. */
  actual: number;
  /** Notes' worth of time occupied, e.g. 2 for a triplet. */
  normal: number;
  memberIds: Id[];
}

/**
 * A chord symbol anchored to a position in the bar. `text` is always the verbatim
 * input: unparseable text is kept and flagged, never rejected (ADR-0012). Parsing to
 * structure arrives with the `music` package in V5.
 */
/**
 * A by-hand move of a chord symbol or text direction from where layout put it (SIB2-313), in staff spaces: `dx` to the
 * right, `dy` downward (SVG's y). Optional-and-absent, so no stored document changes (ADR-0028); `nudge.set` with 0, 0
 * removes it. It rides on the object, so it survives re-layout, a changed bar width and a transposed render.
 */
export interface Nudge {
  dx: number;
  dy: number;
}

/** The furthest a nudge may move an object, in staff spaces: far enough to clear a crowded bar, never off the page. */
export const NUDGE_LIMIT = 30;

export interface Chord {
  id: Id;
  onset: number;
  text: string;
  /** Moved by hand from its laid-out place (SIB2-313). */
  nudge?: Nudge;
  /**
   * An explicit spelling that survives transposition (ADR-0017), the chord counterpart of a note's
   * `spellingPinned`. When set, the root (and any slash bass) keep their spelled interval under
   * transposition and part rendering rather than being re-spelled by the destination key — the
   * escape hatch for a chromatic chord the key signature would spell against its function. Added at
   * schema v2 (V6d), backfilled `false` onto every chord written before it.
   */
  spellingPinned: boolean;
  confidence: Confidence;
  review: Review;
}

/** Non-chord text found in the chord band, kept rather than discarded (Q56). */
export interface Annotation {
  id: Id;
  onset: number;
  text: string;
  /** Moved by hand from its laid-out place (SIB2-313). */
  nudge?: Nudge;
  confidence: Confidence;
  review: Review;
  /**
   * A dashed continuation line after the text, to the end of the bar with this id (SIB2-170), closing with a hook:
   * "cue ----|". Optional-and-absent, so no stored document changes and `SCHEMA_VERSION` stays (ADR-0028); a bar
   * id rather than a number so a bar insert or removal does not move it. An id that no longer resolves draws nothing.
   */
  lineEndBarId?: Id;
}

export type StartBarline = 'none' | 'repeat-start';

export type EndBarline = 'single' | 'double' | 'final' | 'repeat-end';

export type EndingRole = 'start' | 'continue' | 'stop' | 'start-stop';

/** 1st/2nd endings over a repeated section. Supported, not detected (ADR-0021). */
export interface Ending {
  numbers: number[];
  role: EndingRole;
}

/**
 * One entry of the global measure grid (ADR-0041's "measure"): what is true of bar N for every staff. The
 * field keeps its pre-ADR-0041 name `bars` and the type `Bar`, because renaming it would touch every consumer for
 * no change in meaning. A bar's notes, rests and tuplets live in `Score.parts`, its chords and annotations in
 * `Score.harmony`; read them through the accessors in `staves.ts` (`barView`), never by hand.
 */
export interface Bar {
  id: Id;
  /** 0 is the pickup bar; bar 1 is the first full bar (ADR-0007). */
  number: number;
  startBarline: StartBarline;
  endBarline: EndBarline;
  ending: Ending | null;
  review: Review;
  /**
   * An override of the four-bar grid's line breaking (SIB2-174). `after`: the line ends after this bar,
   * even short of the grid. `join`: this bar continues the previous line even though it begins a section,
   * which would otherwise force a break. Optional-and-absent, so no stored document changes (ADR-0028).
   */
  lineBreak?: LineBreak;
  /**
   * Navigation marks (SIB2-175, ADR-0021 amendment): a segno or coda sign at the bar's start, and one jump text
   * ("D.S. al Coda") at its end. At most one of each kind, in `NAV_KINDS` order. Optional-and-absent, so no stored
   * document changes (ADR-0028). Purely navigational: nothing plays or repeats from them.
   */
  nav?: NavKind[];
}

export type NavKind =
  | 'segno'
  | 'coda'
  | 'to-coda'
  | 'fine'
  | 'dc'
  | 'ds'
  | 'dc-al-fine'
  | 'dc-al-coda'
  | 'ds-al-fine'
  | 'ds-al-coda';

/** Canonical order: the signs first, then the jump texts. */
export const NAV_KINDS: readonly NavKind[] = [
  'segno',
  'coda',
  'to-coda',
  'fine',
  'dc',
  'ds',
  'dc-al-fine',
  'dc-al-coda',
  'ds-al-fine',
  'ds-al-coda',
];

/** The two kinds drawn as a glyph at the bar's start; every other kind is a text at its end. */
export const NAV_SIGNS: readonly NavKind[] = ['segno', 'coda'];

/** The text a jump kind prints. Signs have none. */
export const NAV_TEXT: Readonly<Partial<Record<NavKind, string>>> = {
  'to-coda': 'To Coda',
  fine: 'Fine',
  dc: 'D.C.',
  ds: 'D.S.',
  'dc-al-fine': 'D.C. al Fine',
  'dc-al-coda': 'D.C. al Coda',
  'ds-al-fine': 'D.S. al Fine',
  'ds-al-coda': 'D.S. al Coda',
};

/** One voice's content of one bar of one staff (ADR-0041). `index` is 1-based and is the `v2` of an address. */
export interface Voice {
  index: number;
  /** In onset order. Ordinal addressing breaks ties by insertion order (ADR-0007). */
  items: BarItem[];
  tuplets: Tuplet[];
}

/** One staff's content of one bar: its voices. `barId` ties it to the global grid. */
export interface StaffBar {
  barId: Id;
  voices: Voice[];
  /**
   * A clef change at the start of this bar (`clef set s2.bar5`, ADR-0041 section 1): from here the staff reads in
   * this clef until the next change. Optional-and-absent, so no stored document changes (ADR-0028); the staff's own
   * `clef` is the opening one.
   */
  clef?: Clef;
}

export type StaffType = 'standard' | 'percussion' | 'tab';

export type Clef = 'treble' | 'bass' | 'alto' | 'tenor' | 'percussion';

/** `clef` is the staff's opening clef; a change at a bar is `StaffBar.clef`. Nothing draws either yet: every staff is treble. */
export interface Staff {
  id: Id;
  type: StaffType;
  clef: Clef;
  bars: StaffBar[];
}

/**
 * An instrument line (ADR-0041 "Part"; not the transposition *view* of `export --for`, ADR-0016). `instrument` is a
 * General MIDI program or null; `transposition` is semitones from sounding to written pitch (0 for a concert part).
 */
export interface Part {
  id: Id;
  name: string;
  /**
   * The abbreviation printed at the head of every system after the first, and MusicXML's `<part-abbreviation>`
   * (SIB2-286). Optional-and-absent, so no migration (ADR-0028); absent draws no name on later systems.
   */
  shortName?: string;
  instrument: number | null;
  transposition: number;
  staves: Staff[];
}

/** Chord symbols and text above the top staff for one bar, anchored by onset (ADR-0041's harmony lane). */
export interface HarmonyBar {
  barId: Id;
  chords: Chord[];
  annotations: Annotation[];
}

/**
 * The pre-ADR-0041 `Bar`, rebuilt on demand: the grid entry plus the first staff's first voice and the harmony lane.
 * Not stored. It is what a lead-sheet consumer wants and what `barView` returns, so single-voice code reads
 * `view.items` without knowing how the document nests them.
 */
export interface BarView extends Bar {
  items: BarItem[];
  tuplets: Tuplet[];
  chords: Chord[];
  annotations: Annotation[];
}

export type LineBreak = 'after' | 'join';

export const LINE_BREAKS: readonly LineBreak[] = ['after', 'join'];

export const MIN_BARS_PER_SYSTEM = 1;
export const MAX_BARS_PER_SYSTEM = 8;

/**
 * A saved part view (SIB2-314): a named way of printing the same chart for one player, with its own instrument and its
 * own bars to a line. It is the render-time part (ADR-0016) given a name and a layout, kept in `meta.partViews`; the
 * chart's notes are never copied, so editing the chart edits every part. `instrument` is one of `PART_INSTRUMENTS`
 * (`concert` for a part that only differs in layout), held as a string here because `model` cannot import `music`.
 */
export interface PartView {
  name: string;
  instrument: string;
  /** Bars to a line for this part, 1 to 8; absent keeps the chart's own setting. */
  barsPerSystem?: number;
}

export const MAX_PART_VIEWS = 12;
export const MAX_PART_VIEW_NAME = 40;

// ---------------------------------------------------------------------------
// Structure and the score itself
// ---------------------------------------------------------------------------

/**
 * A named division of the form. Load-bearing for layout, not only notation: a
 * section boundary forces a line break (ADR-0015).
 */
export interface Section {
  id: Id;
  /** The bar number the section begins on. */
  startBar: number;
  /** The rehearsal letter, when the section carries one. */
  letter: string | null;
  name: string | null;
}

export interface ScoreMeta {
  title: string;
  /**
   * Printed under the title, centred (SIB2-180). Absent means none: optional-and-absent like `footer`, so no
   * stored document changes and `SCHEMA_VERSION` stays (ADR-0028).
   */
  subtitle?: string;
  /** Lines break on `\n`, so a second composer is a second line, right-aligned under the first. */
  composer: string;
  /** An arranger credit printed under the composer lines (SIB2-180). Optional-and-absent, as `subtitle`. */
  arranger?: string;
  /** The optional style or tempo line. */
  style: string | null;
  key: KeySignature;
  time: TimeSignature;
  /**
   * A copyright or credit line printed in the page's bottom margin (SIB2-172). Absent means none —
   * an optional field rather than a backfilled one, so no document written before it changes shape
   * and `SCHEMA_VERSION` stays (ADR-0028). Lines break on `\n`; the layout wraps what is too long.
   */
  footer?: PageFooter;
  /**
   * Where the clef and key signature are drawn (SIB2-173). Absent means `every`: the head of every system, as
   * before. Optional-and-absent, like `footer`, so no stored document changes and `SCHEMA_VERSION` stays.
   */
  signaturePolicy?: SignaturePolicy;
  /** Bars to a line (SIB2-174), 1 to 8. Absent means the four-bar grid (ADR-0015); 4 is stored as absent. */
  barsPerSystem?: number;
  /**
   * The chord symbology the score prints in (SIB2-163): `-7` vs `m7` vs `MI7`, `Δ` vs `maj7`. Absent
   * means `standard`, the style every surface drew before — optional rather than backfilled, so no
   * existing document changes and `SCHEMA_VERSION` stays (ADR-0028). It is a *rendering* choice: the
   * chord text itself stays the one canonical spelling (ADR-0012), so MusicXML and `show` are unmoved.
   */
  chordStyle?: ChordStylePreset;
  /**
   * The tempo mark (SIB2-177): a beat unit and beats per minute, drawn with a note glyph above the first bar. It
   * is separate from the `style` text line, which stays free text. Optional-and-absent, so no stored document
   * changes and `SCHEMA_VERSION` stays (ADR-0028). It is notation only: nothing plays.
   */
  tempo?: Tempo;
  /**
   * How systems are broken (ADR-0041 section 5, SIB2-227). `lead-sheet` (also what absence means) is the four-bar
   * grid of ADR-0015, exactly as before. `score` breaks a system when the next bar would not fit the line, the way a
   * multi-staff score is set. Optional-and-absent like `footer`, so **no migration**: no stored document changes and
   * `SCHEMA_VERSION` stays (ADR-0028). No op sets it yet (a later slice adds the `meta.set` field with its verb).
   */
  layout?: ScoreLayoutKind;
  /**
   * Print each part's name at the left of its staves: the full name on the first system, the short name on later ones
   * (SIB2-286). Optional-and-absent like `layout`: absent (or false) reserves no room and draws nothing, so every
   * chart made before it renders byte-identically (ADR-0028, no migration).
   */
  showInstrumentNames?: boolean;
  /** Saved part views (SIB2-314). Optional-and-absent, so no migration (ADR-0028). */
  partViews?: PartView[];
  /**
   * Draw a guitar chord diagram over each chord symbol that has one (SIB2-311). Optional-and-absent like
   * `showInstrumentNames`: absent (or false) reserves no room and draws nothing, so every chart made before it renders
   * byte-identically (ADR-0028, no migration). The fingering is derived from the chord text, never stored.
   */
  chordDiagrams?: boolean;
  /**
   * Page setup (SIB2-287): margins, staff size and the gap between systems, in millimetres. Every field is optional and an
   * absent field keeps the layout's own default, so a chart with no `page` renders exactly as it always has (ADR-0028,
   * no migration). Set by `page.set`.
   */
  page?: PagePrefs;
}

/** Page margins in millimetres. */
export interface PageMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * A score's page setup (`meta.page`). `staffSize` is the height of the five-line staff (a rastral size: 7 mm is a common
 * lead-sheet size, 5 mm a small cue-size part), and the whole page scales with it, text included, the way Sibelius's staff
 * size does. `systemGap` is the clear space between two systems.
 */
export interface PagePrefs {
  margin?: Partial<PageMargins>;
  staffSize?: number;
  systemGap?: number;
}

/** The layout's own values in millimetres, rounded: what a control shows as the default (the layout does not read these). */
export const PAGE_DEFAULTS_MM = { staffSize: 8.5, margin: { top: 11.9, right: 13.5, bottom: 11.9, left: 13.5 }, systemGap: 4.2 } as const;

/** The ranges `page.set` accepts, in millimetres. */
export const PAGE_LIMITS_MM = { staffSize: [4, 14], margin: [3, 60], systemGap: [0, 40] } as const;

/** How a score's systems are broken. See `ScoreMeta.layout`. */
export type ScoreLayoutKind = 'lead-sheet' | 'score';

export const SCORE_LAYOUT_KINDS: readonly ScoreLayoutKind[] = ['lead-sheet', 'score'];

/** A metronome mark: `unit` is the beat (a quarter, a dotted quarter) and `bpm` how many of them a minute. */
export interface Tempo {
  unit: { value: 1 | 2 | 4 | 8; dots: 0 | 1 };
  bpm: number;
}

export const TEMPO_UNITS: readonly Tempo['unit']['value'][] = [1, 2, 4, 8];
export const MIN_TEMPO = 20;
export const MAX_TEMPO = 400;

/**
 * `every` system, the `first` system only, or the first system of every `page` (what a page turn wants: the
 * reader sees the clef and key again). The time signature is printed once either way (ADR-0021).
 */
export type SignaturePolicy = 'every' | 'first' | 'page';

export const SIGNATURE_POLICIES: readonly SignaturePolicy[] = ['every', 'first', 'page'];

/** The named chord symbologies. `standard` is the default and is stored as absence. */
export type ChordStylePreset = 'standard' | 'dash' | 'words' | 'real-book' | 'nashville' | 'roman';

export const CHORD_STYLE_PRESETS: readonly ChordStylePreset[] = ['standard', 'dash', 'words', 'real-book', 'nashville', 'roman'];

/** Which pages carry the footer. `all` is the default a plain `--footer` means. */
export type FooterPages = 'first' | 'last' | 'all';

export const FOOTER_PAGES: readonly FooterPages[] = ['first', 'last', 'all'];

export interface PageFooter {
  text: string;
  pages: FooterPages;
}

export const MAX_FOOTER_LENGTH = 500;

/**
 * A curve between two objects, the shape ADR-0041's `spanners[]` lane adopts unchanged: a kind and the ids
 * of the objects it starts and ends on, so it survives the model becoming parts x staves x voices (ids are
 * stable, positions are not). Only `slur` exists so far; ottava and hairpins join as new kinds.
 *
 * A slur runs from one note to a later one, in this bar or another. It is a phrase mark, not a tie: a tie
 * joins two notes of one pitch into one sound, a slur says "play these connected" over any pitches.
 */
export interface Spanner {
  id: Id;
  kind: SpannerKind;
  /** The note it begins on. */
  startId: Id;
  /** The note it ends on, later in reading order than `startId`. */
  endId: Id;
  /** Which side of the staff it is drawn. Absent means by stem direction (see the engraver). */
  placement?: SpannerPlacement;
  /**
   * An `ottava` only (SIB2-184): `up` is 8va, the notes sound an octave above what is written, and the line is
   * drawn above the staff; `down` is 8vb, sounding an octave below what is written, drawn below. The notes keep
   * their sounding pitch (what every chord, part and MusicXML pitch already means); only the engraver and the
   * hit test draw them shifted. Optional on the shared shape so ADR-0041's lane takes it unchanged.
   */
  octaveShift?: OctaveShift;
  /** A `hairpin` only (SIB2-274): which way the wedge opens. Always drawn below the staff. */
  hairpin?: HairpinShape;
}

export type OctaveShift = 'up' | 'down';

export const OCTAVE_SHIFTS: readonly OctaveShift[] = ['up', 'down'];

export type SpannerKind = 'slur' | 'ottava' | 'hairpin';

export const SPANNER_KINDS: readonly SpannerKind[] = ['slur', 'ottava', 'hairpin'];

/** A `hairpin` opens (`crescendo`, getting louder) or closes (`diminuendo`) to the right (SIB2-274). */
export type HairpinShape = 'crescendo' | 'diminuendo';

export const HAIRPIN_SHAPES: readonly HairpinShape[] = ['crescendo', 'diminuendo'];

export type SpannerPlacement = 'above' | 'below';

export const SPANNER_PLACEMENTS: readonly SpannerPlacement[] = ['above', 'below'];

export interface Score {
  schemaVersion: number;
  id: Id;
  meta: ScoreMeta;
  /** The global measure grid, in bar-number order. A pickup, when present, is `bars[0]` with number 0. */
  bars: Bar[];
  sections: Section[];
  /** Chords and text, one entry per bar of `bars` (a missing entry reads as empty). */
  harmony: HarmonyBar[];
  /** Instrument lines, each with staves holding per-bar voices. Every existing chart has one part, one staff, one voice. */
  parts: Part[];
  /**
   * Slurs (SIB2-167), and later ottava and hairpins (ADR-0041). Optional-and-absent, so no document
   * written before it changes shape and `SCHEMA_VERSION` stays (ADR-0028): a missing lane reads as empty.
   */
  spanners?: Spanner[];
}
