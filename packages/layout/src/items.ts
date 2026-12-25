import type {
  Articulation,
  AccidentalDisplay,
  Clef as ModelClef,
  Alter,
  Duration,
  DrumId,
  NoteheadKind,
  EndBarline,
  EndingRole,
  Id,
  KeySignature,
  NavKind,
  Nudge,
  Dynamic,
  HairpinShape,
  Lyric,
  Pitch,
  StartBarline,
  TieRole,
  TimeSignature,
} from '@sibei/model';

/**
 * The layout contract (`PLAN.md`, ADR-0014). Everything below is engine-independent:
 * nothing here may mention VexFlow, and the draw adapter consumes only this.
 *
 * The division of labour: layout owns everything above the bar — which bars go on
 * which line, where each bar box sits and how wide it is, page breaks, the header.
 * The draw adapter owns engraving inside a bar box: stem direction, beam grouping,
 * accidental stacking, note spacing within the box. That is the split ADR-0014
 * assumes when it lists what VexFlow supplies and what stays ours.
 */

/** The model's clefs. A single-staff chart only ever carries `treble`; the others appear on a multi-staff system. */
export type Clef = ModelClef;

export interface ClefItem {
  kind: 'clef';
  clef: Clef;
  /** A clef change in the middle of a system (SIB2-241): drawn small, in the bar's lead-in, not the system's opening clef. */
  change?: true;
}

export interface KeySignatureItem {
  kind: 'keySignature';
  key: KeySignature;
  /** Position on the circle of fifths: positive sharps, negative flats. */
  fifths: number;
}

export interface TimeSignatureItem {
  kind: 'timeSignature';
  time: TimeSignature;
}

export interface BarNumberItem {
  kind: 'barNumber';
  text: string;
}

export interface RehearsalMarkItem {
  kind: 'rehearsalMark';
  sectionId: Id;
  /** The letter, or '' for a section that has only a name. */
  text: string;
  /** The section's name (SIB2-176), boxed beside the letter; absent when the section has none. */
  name?: string;
}

/** The tempo mark (SIB2-177): on the score's first bar only, above the staff, after any rehearsal box. */
export interface TempoItem {
  kind: 'tempo';
  unit: { value: number; dots: number };
  bpm: number;
}

/**
 * A navigation mark (SIB2-175): a segno or coda sign at the bar's start, or a jump text ("D.S. al Coda") at its end.
 * Drawn above the staff in a row of its own, above the rehearsal row; which end is the kind's (`NAV_SIGNS`).
 */
export interface NavItem {
  kind: 'nav';
  nav: NavKind;
}

/** One grace note on a note (SIB2-185), drawn small before it. Takes no onset and no bar time. */
export interface GraceItem {
  graceId: Id;
  pitch: Pitch;
  value: 8 | 16 | 32;
  slashed: boolean;
  accidental: AccidentalDisplay;
  /** Resolved here like a note's, against the key and the earlier graces of the group. */
  accidentalGlyph: Alter | null;
}

/**
 * One more pitch of a stacked chord (SIB2-243, ADR-0041 "As built: stacked chords"): drawn as a head on the carrying
 * note's stem. It carries what is per-pitch: its id (a tie names it), pitch, the accidental to draw and its tie role.
 */
export interface ToneItem {
  toneId: Id;
  pitch: Pitch;
  accidental: AccidentalDisplay;
  accidentalGlyph: Alter | null;
  tie: TieRole;
}

export interface NoteItem {
  kind: 'note';
  noteId: Id;
  /** Ticks from the start of the bar. */
  onset: number;
  /** The 1-based beat the onset falls on, as the CLI addresses it. */
  beat: number;
  duration: Duration;
  pitch: Pitch;
  /** Under an ottava line (SIB2-184): `pitch` stays the sounding pitch; it is drawn shifted (`writtenPitch`). */
  ottava?: 'up' | 'down';
  /** The model's request. `auto` has already been resolved into `accidentalGlyph`. */
  accidental: AccidentalDisplay;
  /**
   * The accidental to draw, or null for none. Which accidental appears is a notation
   * decision — it depends on the key signature and on what the bar has already
   * altered — so it is resolved here, engine-independently. Stacking and collision
   * avoidance remain the draw adapter's job (ADR-0014).
   */
  accidentalGlyph: Alter | null;
  tie: TieRole;
  tupletId: Id | null;
  flagged: boolean;
  /**
   * The x the item's column sits at on this system, in layout units: set only on a multi-staff or multi-voice
   * system (SIB2-227), where every item with the same onset in a bar, on any staff or voice, shares one x. Absent on a
   * single-staff single-voice chart, whose adapter spaces the bar's notes itself.
   */
  x?: number;
  /** A fermata above this note (SIB2-183). */
  fermata?: boolean;
  /** A dynamic marking under this note (SIB2-274). */
  dynamic?: Dynamic;
  /** Lyric syllables under this note, in verse order (SIB2-273). */
  lyrics?: Lyric[];
  /** Staccato, accent and marcato marks, in stacking order (SIB2-179). */
  articulations?: Articulation[];
  /** Grace notes before this note, in reading order (SIB2-185). */
  graces?: GraceItem[];
  /**
   * The other pitches of a stacked chord, in the order the model stores them (SIB2-243); `pitch` is one member of
   * the chord too. Absent on a lone note, so every single-note chart's items are exactly what they were.
   */
  tones?: ToneItem[];
  /** The drum this note strikes on a percussion staff (slice 6): `pitch` is then where it is written. */
  drum?: DrumId;
  /** A notehead other than the drum's own. */
  head?: NoteheadKind;
}

export interface RestItem {
  kind: 'rest';
  restId: Id;
  onset: number;
  beat: number;
  duration: Duration;
  tupletId: Id | null;
  flagged: boolean;
  /** See `NoteItem.x`. */
  x?: number;
  /** A fermata above this rest (SIB2-183). */
  fermata?: boolean;
  /** A dynamic marking under this rest (SIB2-274). */
  dynamic?: Dynamic;
}

export interface ChordSymbolItem {
  kind: 'chordSymbol';
  chordId: Id;
  onset: number;
  beat: number;
  /** Verbatim chord text; the draw adapter typesets it, it does not validate it. */
  text: string;
  /**
   * The note or rest the symbol sits above — the onset at or before the chord's own.
   * Null when the bar has nothing to anchor to.
   */
  anchorItemId: Id | null;
  flagged: boolean;
  /** See `NoteItem.x`. */
  x?: number;
  /** Moved by hand, in staff spaces (SIB2-313); the engraver and the hit-test both add it. */
  nudge?: Nudge;
}

export interface AnnotationItem {
  kind: 'annotation';
  annotationId: Id;
  onset: number;
  beat: number;
  text: string;
  anchorItemId: Id | null;
  flagged: boolean;
  /** See `NoteItem.x`. */
  x?: number;
  /** Moved by hand, in staff spaces (SIB2-313). */
  nudge?: Nudge;
  /** A dashed line begins after this text (SIB2-170); `endsHere` when it closes in this same bar. */
  line?: { endsHere: boolean };
}

/**
 * The middle or end of a text direction's dashed line (SIB2-170), on each later bar it covers. Segments abut across
 * barlines and across a system break, so a line that wraps simply continues on the next system's first bar.
 */
export interface DirectionLineItem {
  kind: 'directionLine';
  annotationId: Id;
  /** The bar the line closes on: it ends with a hook rather than running on to the barline. */
  endsHere: boolean;
}

export interface TupletBracketItem {
  kind: 'tupletBracket';
  tupletId: Id;
  actual: number;
  normal: number;
  memberIds: Id[];
}

export interface BarlineItem {
  kind: 'barline';
  position: 'start';
  barline: StartBarline;
}

export interface EndBarlineItem {
  kind: 'endBarline';
  position: 'end';
  barline: EndBarline;
}

export interface EndingItem {
  kind: 'ending';
  numbers: number[];
  role: EndingRole;
}

export type LayoutBarItem =
  | ClefItem
  | KeySignatureItem
  | TimeSignatureItem
  | BarNumberItem
  | RehearsalMarkItem
  | TempoItem
  | NoteItem
  | RestItem
  | ChordSymbolItem
  | AnnotationItem
  | DirectionLineItem
  | TupletBracketItem
  | BarlineItem
  | EndBarlineItem
  | EndingItem
  | NavItem;

export type LayoutBarItemKind = LayoutBarItem['kind'];

/**
 * Every kind the contract can emit. The draw adapter must handle all of them, which
 * is asserted rather than trusted.
 */
export const LAYOUT_BAR_ITEM_KINDS: readonly LayoutBarItemKind[] = [
  'clef',
  'keySignature',
  'timeSignature',
  'barNumber',
  'rehearsalMark',
  'tempo',
  'note',
  'rest',
  'chordSymbol',
  'annotation',
  'directionLine',
  'tupletBracket',
  'barline',
  'endBarline',
  'ending',
  'nav',
];

export type LayoutTextRole = 'title' | 'subtitle' | 'composer' | 'arranger' | 'style';

export const LAYOUT_TEXT_ROLES: readonly LayoutTextRole[] = ['title', 'subtitle', 'composer', 'arranger', 'style'];

export interface LayoutText {
  role: LayoutTextRole;
  text: string;
  x: number;
  /** Baseline. */
  y: number;
  size: number;
  align: 'left' | 'center' | 'right';
}

/**
 * A tie between two note onsets. A null endpoint means the tie continues past this
 * system's edge, so the adapter draws a partial curve.
 */
export interface LayoutTie {
  fromNoteId: Id | null;
  toNoteId: Id | null;
}

/**
 * An ottava line on one system (SIB2-184). A null end means the line carries on past this system's edge;
 * only the system a line starts on carries its `8va`/`8vb` label.
 */
export interface LayoutOttava {
  id: Id;
  shift: 'up' | 'down';
  fromNoteId: Id | null;
  toNoteId: Id | null;
  labelled: boolean;
  /** The staff of a multi-staff system the line belongs to, when it is not the top one (ADR-0041, SIB2-233). */
  staff?: number;
}

/**
 * A slur between two notes (SIB2-167/168). Like a tie, a null endpoint means it continues past this
 * system's edge, so a slur that crosses a system break is two of these, one on each side. `placement`
 * is the score's choice; absent, the engraver decides from the stems under the curve.
 */
export interface LayoutSlur {
  id: Id;
  fromNoteId: Id | null;
  toNoteId: Id | null;
  placement?: 'above' | 'below';
}

/**
 * A hairpin on one system (SIB2-274). A null end means the wedge carries on past this system's edge, so a hairpin
 * across a system break is two halves, one on each side; drawn below the staff in the dynamics row.
 */
export interface LayoutHairpin {
  id: Id;
  shape: HairpinShape;
  fromNoteId: Id | null;
  toNoteId: Id | null;
  /** The staff of a multi-staff system the wedge belongs to, when it is not the top one. */
  staff?: number;
}

/**
 * The line between two syllables of one verse (SIB2-273): a `hyphen` between a `begin` or `middle` syllable and the next,
 * or an `extend` line from a syllable on through the notes it is held over. A null `toNoteId` is a hyphen with no next
 * syllable on this system (it trails after its own text) or an extender that carries on past the system's edge; a null
 * `fromNoteId` is an extender arriving from the previous system.
 */
export interface LayoutLyricLink {
  verse: number;
  kind: 'hyphen' | 'extend';
  fromNoteId: Id | null;
  toNoteId: Id | null;
  /** The staff of a multi-staff system the syllables are under, when it is not the top one. */
  staff?: number;
}
