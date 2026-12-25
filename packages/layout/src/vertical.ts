import type { BarView, Clef, Id, OctaveShift, Pitch } from '@sibei/model';
import { STACKED_ARTICULATIONS, STEPS } from '@sibei/model';
import type { PageSpec } from './page.js';

/**
 * How much vertical room a system needs, derived from the music in it.
 *
 * Two things depend on this. Notes reach above and below the staff, so a system
 * carrying a C6 and an E3 is taller than one that stays on the staff. And chord
 * symbols want a **common baseline**: a lead sheet reads as a line of harmony above a
 * line of melody, and a symbol nudged upward by the note beneath it breaks that line.
 *
 * VexFlow places a chord symbol at `min(the stave's top-text line, just above the
 * note)`, so it can be lifted by a tall note but never pushed down. Reserving room for
 * the tallest note in the system therefore makes the first term always win, and the
 * baseline comes out flat. Deciding how much room that is, is a layout decision, which
 * is why it is computed here and not in the adapter (ADR-0014).
 */

/** Diatonic index of a pitch: octave * 7 + step, ignoring accidentals. */
function diatonic(pitch: Pitch): number {
  return pitch.octave * 7 + STEPS.indexOf(pitch.step);
}

/** Treble clef's top line is F5 (the middle line is B4, the bottom E4; see `staffInk`). */
const TREBLE_TOP_LINE = diatonic({ step: 'F', alter: 0, octave: 5 });

/**
 * The top line of each pitched clef as a diatonic index (a staff's lines are a third apart, so the middle line is 4
 * below the top and the bottom 8). Treble is what every single-staff chart has always used; the others serve the
 * lower staves of a multi-staff system (SIB2-227). A percussion staff has no pitch, so no ink.
 */
const CLEF_TOP_LINE: Record<Exclude<Clef, 'percussion'>, number> = {
  treble: TREBLE_TOP_LINE,
  bass: diatonic({ step: 'A', alter: 0, octave: 3 }),
  alto: diatonic({ step: 'G', alter: 0, octave: 4 }),
  tenor: diatonic({ step: 'E', alter: 0, octave: 4 }),
};

/** One diatonic step is half a staff space. */
const STEP_UNITS = 5;

/** A stem runs about three and a half spaces from its notehead. */
const STEM_UNITS = 35;

/** Half a notehead, so the glyph's own extent is covered. */
const NOTEHEAD_UNITS = 5;

/**
 * Grace notes (SIB2-185) are drawn at this fraction of a normal note, with an up stem of `GRACE_STEM_UNITS`. The
 * engraver draws them by the same two numbers, so what layout reserves above the staff is what is drawn.
 */
export const GRACE_SCALE = 0.65;
export const GRACE_STEM_UNITS = 23;

/** An ottava line sits this far past the highest or lowest note ink, and takes this much room itself (SIB2-184). */
/** The row above the rehearsal row that holds a system's navigation marks (SIB2-175): a segno, coda or "D.S. al Coda". */
export const NAV_BAND = 42;

/**
 * The guitar chord diagram over a chord symbol (SIB2-311), in layout units, shared with the engraver. The band is only
 * added to a system when the score asks for diagrams, so a chart without them is laid out exactly as it was.
 */
export const DIAGRAM_STRING_GAP = 4.5;
export const DIAGRAM_FRET_GAP = 5.5;
export const DIAGRAM_FRETS = 4;
/** The row above the grid for the open (o) and muted (x) markers. */
export const DIAGRAM_MARKER_ROW = 8;
export const DIAGRAM_WIDTH = DIAGRAM_STRING_GAP * 5;
export const DIAGRAM_HEIGHT = DIAGRAM_MARKER_ROW + DIAGRAM_FRET_GAP * DIAGRAM_FRETS;
/** Clear space between the chord symbol's top and the diagram's foot. */
export const DIAGRAM_GAP = 4;
export const DIAGRAM_BAND = DIAGRAM_HEIGHT + DIAGRAM_GAP + 3;
/** A 1st/2nd ending's bracket and number sit at the very top of the band, so a system with one keeps this much clear above the diagrams. */
export const DIAGRAM_ENDING_CLEAR = 16;
export const OTTAVA_GAP = 15;
export const OTTAVA_BAND = 6;

/**
 * The dynamics row under the staff (SIB2-274). Its baseline sits `DYNAMICS_GAP + DYNAMICS_ASCENT` below the lowest ink
 * (and any 8vb line); the glyphs reach `DYNAMICS_ASCENT` above it and `DYNAMICS_DESCENT` below. A hairpin is drawn in
 * the same row, centred `DYNAMICS_MID` above the baseline. The engraver places by the same numbers.
 */
export const DYNAMICS_GAP = 8;
export const DYNAMICS_ASCENT = 17;
export const DYNAMICS_DESCENT = 7;
export const DYNAMICS_MID = 6;

/**
 * The lyric rows under the staff (SIB2-273): one baseline per verse in use, the first `LYRIC_GAP + LYRIC_ASCENT` below
 * whatever is above it (the ink, an 8vb line, the dynamics row) and each next one `LYRIC_PITCH` below. The engraver
 * sets its text at `LYRIC_SIZE` and places by the same numbers.
 */
export const LYRIC_SIZE = 13;
export const LYRIC_GAP = 6;
export const LYRIC_ASCENT = 10;
export const LYRIC_DESCENT = 4;
export const LYRIC_PITCH = 17;

/** The highest verse number any note of these bars carries; 0 when there are no lyrics. */
export function lyricVerses(bars: readonly BarView[]): number {
  let verses = 0;
  for (const bar of bars) {
    for (const item of bar.items) {
      if (item.kind === 'note') for (const lyric of item.lyrics ?? []) verses = Math.max(verses, lyric.verse);
    }
  }
  return verses;
}

/** Put `verses` lyric rows under `inkBelow`: the first baseline's offset below the bottom line, and the ink left. */
export function lyricsRow(inkBelow: number, verses: number): { offset: number; inkBelow: number } {
  const offset = inkBelow + LYRIC_GAP + LYRIC_ASCENT;
  return { offset, inkBelow: offset + (verses - 1) * LYRIC_PITCH + LYRIC_DESCENT };
}

/** Whether any note or rest of these bars carries a dynamic. */
export function hasDynamics(bars: readonly BarView[]): boolean {
  return bars.some((bar) => bar.items.some((item) => item.dynamic !== undefined));
}

/**
 * Put a dynamics row under `inkBelow`: its baseline's offset below the bottom line, and the ink the row leaves. Only a
 * staff that has a dynamic or a hairpin calls this, so a chart without either reserves nothing.
 */
export function dynamicsRow(inkBelow: number): { offset: number; inkBelow: number } {
  const offset = inkBelow + DYNAMICS_GAP + DYNAMICS_ASCENT;
  return { offset, inkBelow: offset + DYNAMICS_DESCENT };
}

/**
 * A fermata's room above the top line (SIB2-183): its baseline sits at least `FERMATA_BASE` above the staff and
 * `FERMATA_GAP` above the note's head or stem, and the glyph is about `FERMATA_HEIGHT` tall. The engraver
 * places it by the same three numbers (`packages/engrave/src/marks.ts`), so what layout reserves is what is drawn.
 */
export const FERMATA_BASE = 15;
export const FERMATA_GAP = 10;
export const FERMATA_HEIGHT = 15;

/** Room one articulation mark takes beside a notehead: its glyph plus the gap (SIB2-179), shared with the engraver. */
export const ARTICULATION_BAND = 12;
/** How far a jazz scoop, plop, fall or doit reaches above or below the notehead's edge (SIB2-309): 1.5 spaces less the half head. */
export const SIDE_MARK_REACH = 10;

export interface SystemVertical {
  /** Units from the top of the system to the top staff line. */
  aboveStaff: number;
  /** Units from the bottom staff line to the bottom of the system. */
  belowStaff: number;
  /** Units above the top staff line where every chord symbol's baseline sits. */
  chordBaselineOffset: number;
  /** Units above the top staff line of the foot of the chord diagrams' band (SIB2-311), when the system has diagrams. */
  diagramOffset?: number;
  /** Units above the top staff line of an 8va line (SIB2-184), when the system has one. */
  ottavaAboveOffset?: number;
  /** Units below the bottom staff line of an 8vb line, when the system has one. */
  ottavaBelowOffset?: number;
  /** Units below the bottom staff line of the dynamics baseline, when the system's top staff has dynamics or a hairpin. */
  dynamicsOffset?: number;
  /** Units below the bottom staff line of the first lyric verse's baseline, and how many verses have a row (SIB2-273). */
  lyricOffset?: number;
  lyricVerses?: number;
  height: number;
}

export interface SystemVerticalInput {
  /** The clef in force over a bar, where the staff changes clef (`staffInk`, SIB2-241). */
  clefOf?: (bar: BarView) => Clef;
  /** A staved system's fermata rule (`staffInk`), SIB2-233. */
  lowFermatas?: boolean;
  bars: BarView[];
  hasChords: boolean;
  /** Reserve a band above the chord row for guitar chord diagrams (SIB2-311). */
  chordDiagrams?: boolean;
  /** A bar of this system opens or closes a numbered ending, whose bracket rides above the diagrams (SIB2-311). */
  hasEnding?: boolean;
  hasRehearsalMark: boolean;
  /** A bar of this system carries a navigation mark (SIB2-175): its row sits above everything else. */
  hasNavMark?: boolean;
  /** Notes drawn under an ottava line, so the ink is measured where it is drawn (SIB2-184). */
  shifts?: Map<Id, OctaveShift>;
  ottavaAbove?: boolean;
  ottavaBelow?: boolean;
  /** A hairpin is drawn under this staff on this system (SIB2-274); a dynamic is read off the bars. */
  hairpinBelow?: boolean;
  /** The clef of the staff the ink is measured against; absent is treble, as every chart has always been. */
  clef?: Clef;
  /** Notes whose stem direction a voice fixes, so the ink is measured where it will be drawn. */
  stems?: ReadonlyMap<Id, 'up' | 'down'>;
}

export interface StaffInk {
  /** Units above the top staff line that the notes, stems, marks and fermatas reach. */
  inkAbove: number;
  /** Units below the bottom staff line. */
  inkBelow: number;
}

/**
 * The ink one staff's music puts above and below its five lines, in a given clef. `systemVertical` is this plus the
 * rows a system stacks above it; a multi-staff system asks it once per staff to place the staves (SIB2-227).
 */
export function staffInk(
  bars: readonly BarView[],
  shifts: Map<Id, OctaveShift> | undefined,
  clef: Clef = 'treble',
  stems?: ReadonlyMap<Id, 'up' | 'down'>,
  /** A staved system puts a fermata under a stem-down voice's note and under a note below the staff (SIB2-233). */
  lowFermatas = false,
  /** The clef in force over a bar, where the staff changes clef (SIB2-241); `clef` is the opening one. */
  clefOf?: (bar: BarView) => Clef,
): StaffInk {
  if (clef === 'percussion') return { inkAbove: 0, inkBelow: 0 };
  let inkAbove = 0;
  let inkBelow = 0;

  for (const bar of bars) {
    const barClef = clefOf?.(bar) ?? clef;
    if (barClef === 'percussion') continue;
    const TOP_LINE = CLEF_TOP_LINE[barClef];
    const MIDDLE_LINE = TOP_LINE - 4;
    const BOTTOM_LINE = TOP_LINE - 8;
    for (const item of bar.items) {
      // A fermata rides above the staff and above the note's own ink, so the chord band must clear it
      // (SIB2-183). A rest has no ink above the staff, so it sits at the fixed height.
      if (item.fermata === true && item.kind === 'rest') inkAbove = Math.max(inkAbove, FERMATA_BASE + FERMATA_HEIGHT);
      if (item.kind !== 'note') continue;
      const shift = shifts?.get(item.id);
      const shiftBy = shift === undefined ? 0 : shift === 'up' ? -7 : 7;
      // A stacked chord (SIB2-243) reaches as high as its highest head and as low as its lowest; a lone note is both.
      const indexes = [item.pitch, ...(item.stack ?? []).map((tone) => tone.pitch)].map((pitch) => diatonic(pitch) + shiftBy);
      const highest = Math.max(...indexes);
      const lowest = Math.min(...indexes);
      // A numbered voice's stems are fixed (up for 1 and 3, down for 2 and 4), whatever the pitch (slice 4). Otherwise
      // the head furthest from the middle line decides, and a tie goes down (the engraver's `groupStemDirection`).
      const forced = stems?.get(item.id);
      const stemUp = forced === undefined ? MIDDLE_LINE - lowest > highest - MIDDLE_LINE : forced === 'up';
      const above = (highest - TOP_LINE) * STEP_UNITS + NOTEHEAD_UNITS;
      const below = (BOTTOM_LINE - lowest) * STEP_UNITS + NOTEHEAD_UNITS;
      inkAbove = Math.max(inkAbove, above + (stemUp ? STEM_UNITS : 0));
      // Marks sit on the notehead side, away from the stem, and each takes a band of room (SIB2-179).
      const stacked = stackedMarks(item);
      if (stacked > 0) {
        const room = ARTICULATION_BAND * stacked;
        if (stemUp) inkBelow = Math.max(inkBelow, below + room);
        else inkAbove = Math.max(inkAbove, above + room);
      }
      // A doit or plop climbs above the head and a fall or scoop dips below it, stem or no stem (SIB2-309).
      const sides = item.articulations ?? [];
      if (sides.includes('doit') || sides.includes('plop')) inkAbove = Math.max(inkAbove, above + SIDE_MARK_REACH);
      if (sides.includes('fall') || sides.includes('scoop')) inkBelow = Math.max(inkBelow, below + SIDE_MARK_REACH);
      if (item.fermata === true && lowFermatas && (forced === 'down' || lowest < BOTTOM_LINE)) {
        // Hung under the note: its head, a down stem and an up stem's marks below the head all lie above it.
        const marks = stackedMarks(item) * ARTICULATION_BAND;
        const reach = below + (stemUp ? marks : STEM_UNITS);
        inkBelow = Math.max(inkBelow, Math.max(FERMATA_BASE, reach + FERMATA_GAP) + FERMATA_HEIGHT);
      } else if (item.fermata === true) {
        const marks = stackedMarks(item) * ARTICULATION_BAND;
        const reach = above + (stemUp ? STEM_UNITS : marks);
        inkAbove = Math.max(inkAbove, Math.max(FERMATA_BASE, reach + FERMATA_GAP) + FERMATA_HEIGHT);
      }
      inkBelow = Math.max(inkBelow, below + (stemUp ? 0 : STEM_UNITS));
      // Grace notes are small with an up stem, so they add to the room above and below like a note of their own.
      for (const grace of item.graces ?? []) {
        const graceIndex = diatonic(grace.pitch) + (shift === undefined ? 0 : shift === 'up' ? -7 : 7);
        const graceAbove = (graceIndex - TOP_LINE) * STEP_UNITS + NOTEHEAD_UNITS * GRACE_SCALE + GRACE_STEM_UNITS;
        const graceBelow = (BOTTOM_LINE - graceIndex) * STEP_UNITS + NOTEHEAD_UNITS * GRACE_SCALE;
        inkAbove = Math.max(inkAbove, graceAbove);
        inkBelow = Math.max(inkBelow, graceBelow);
      }
    }
  }

  return { inkAbove: Math.max(inkAbove, 0), inkBelow: Math.max(inkBelow, 0) };
}

export function systemVertical(input: SystemVerticalInput, spec: PageSpec): SystemVertical {
  let { inkAbove, inkBelow } = staffInk(input.bars, input.shifts, input.clef, input.stems, input.lowFermatas === true, input.clefOf);

  // An ottava line goes between the notes and everything above (or below) them, so the chord row rises with it.
  let ottavaAboveOffset: number | undefined;
  let ottavaBelowOffset: number | undefined;
  if (input.ottavaAbove === true) {
    ottavaAboveOffset = inkAbove + OTTAVA_GAP;
    inkAbove = ottavaAboveOffset + OTTAVA_BAND;
  }
  if (input.ottavaBelow === true) {
    ottavaBelowOffset = inkBelow + OTTAVA_GAP;
    inkBelow = ottavaBelowOffset + OTTAVA_BAND;
  }

  let dynamicsOffset: number | undefined;
  if (input.hairpinBelow === true || hasDynamics(input.bars)) {
    const row = dynamicsRow(inkBelow);
    dynamicsOffset = row.offset;
    inkBelow = row.inkBelow;
  }

  let lyricOffset: number | undefined;
  const verses = lyricVerses(input.bars);
  if (verses > 0) {
    const row = lyricsRow(inkBelow, verses);
    lyricOffset = row.offset;
    inkBelow = row.inkBelow;
  }

  const chordBaselineOffset = input.hasChords ? inkAbove + spec.chordClearance : 0;
  const diagramOffset = input.hasChords && input.chordDiagrams === true ? chordBaselineOffset + spec.chordAscent : undefined;
  const chordBand = input.hasChords ? chordBaselineOffset + spec.chordAscent + (diagramOffset === undefined ? 0 : DIAGRAM_BAND + (input.hasEnding === true ? DIAGRAM_ENDING_CLEAR : 0)) : inkAbove;
  const markBand = input.hasRehearsalMark ? chordBand + spec.rehearsalBand : chordBand;

  const aboveStaff = Math.max(spec.aboveStaff, markBand + (input.hasNavMark === true ? NAV_BAND : 0));
  const belowStaff = Math.max(spec.belowStaff, inkBelow);

  return {
    aboveStaff,
    belowStaff,
    chordBaselineOffset,
    ...(diagramOffset === undefined ? {} : { diagramOffset }),
    ...(ottavaAboveOffset === undefined ? {} : { ottavaAboveOffset }),
    ...(ottavaBelowOffset === undefined ? {} : { ottavaBelowOffset }),
    ...(dynamicsOffset === undefined ? {} : { dynamicsOffset }),
    ...(lyricOffset === undefined ? {} : { lyricOffset, lyricVerses: verses }),
    height: aboveStaff + spec.staffHeight + belowStaff,
  };
}

/** How many of a note's marks stack over or under the head; the jazz marks beside it take no such room (SIB2-309). */
export function stackedMarks(item: { articulations?: readonly string[] }): number {
  return (item.articulations ?? []).filter((mark) => (STACKED_ARTICULATIONS as readonly string[]).includes(mark)).length;
}
