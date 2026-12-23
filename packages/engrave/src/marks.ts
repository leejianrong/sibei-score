import { STACKED_ARTICULATIONS } from '@sibei/model';
import type { Articulation } from '@sibei/model';
import { FERMATA_BASE, FERMATA_GAP } from '@sibei/layout';
import type { MusicFont, MusicGlyphName } from './font.js';
import { units } from './font.js';
import type { SvgElement } from './svg.js';

/**
 * Marks over a note or rest: fermatas (SIB2-183) here, articulations alongside them later.
 *
 * Nothing here measures text; the glyph's own advance centres it over the notehead, and the heights are the
 * same layout constants `systemVertical` reserved room for, so what is drawn is what was made room for.
 */

export interface MarkAnchor {
  /** Left edge of the notehead or rest glyph, and its advance. */
  x: number;
  width: number;
  /** The y of the top staff line. */
  staveY: number;
  /** The highest ink of the note itself (head, or stem tip when the stem is up); null for a rest. */
  inkTopY: number | null;
}

/**
 * A fermata, centred over its note or rest, above the staff and above the note's own ink. Its baseline (the
 * dot) sits `FERMATA_BASE` over the top staff line, or `FERMATA_GAP` over a taller note or stem.
 */
/**
 * A fermata under its note (SIB2-233): where a stem-down voice's note takes it, or a note below the staff, so the mark sits
 * over the note's own side instead of crossing the staff to the far side of it. The glyph hangs from its origin, which
 * sits `FERMATA_BASE` under the bottom line, or `FERMATA_GAP` under the head's own ink when that is lower still.
 */
export function fermataBelow(font: MusicFont, anchor: { x: number; width: number; staveY: number; inkBottomY: number }): SvgElement {
  const fromStaff = anchor.staveY + units(4) + FERMATA_BASE;
  const fromInk = anchor.inkBottomY + FERMATA_GAP;
  return font.element('fermataBelow', anchor.x + anchor.width / 2 - font.width('fermataBelow') / 2, Math.max(fromStaff, fromInk));
}

export function fermata(font: MusicFont, anchor: MarkAnchor): SvgElement {
  const fromStaff = anchor.staveY - FERMATA_BASE;
  const fromInk = anchor.inkTopY === null ? fromStaff : anchor.inkTopY - FERMATA_GAP;
  const y = Math.min(fromStaff, fromInk);
  return font.element('fermataAbove', anchor.x + anchor.width / 2 - font.width('fermataAbove') / 2, y);
}

// ---------------------------------------------------------------------------
// Articulations (SIB2-179)
// ---------------------------------------------------------------------------

/** Clearance between a notehead's edge, or the previous mark, and the next mark. */
const ARTICULATION_GAP = units(0.3);
/** A notehead is a staff space tall, so its edge is half a space off its centre. */
const HEAD_HALF = units(0.5);

const MARK_GLYPHS: Record<'staccato' | 'accent' | 'marcato', { above: MusicGlyphName; below: MusicGlyphName }> = {
  staccato: { above: 'articStaccatoAbove', below: 'articStaccatoBelow' },
  accent: { above: 'articAccentAbove', below: 'articAccentBelow' },
  marcato: { above: 'articMarcatoAbove', below: 'articMarcatoBelow' },
};

export interface ArticulationAnchor {
  x: number;
  width: number;
  /** The notehead's centre, y-down. */
  y: number;
  staveY: number;
  /** Marks go on the notehead side, so away from the stem: `down` stems put them above. */
  stem: 'up' | 'down';
  marks: readonly Articulation[];
}

/**
 * The marks on one note, stacked away from the head in `ARTICULATIONS` order (staccato nearest). SMuFL draws
 * each `Above`/`Below` glyph with its origin on the edge nearest the head, so the origin is where the mark
 * starts. The first mark that would land on a staff line is moved to the next space away from the note, the
 * convention for a staccato dot; further marks stack beyond it. The layout reserved `ARTICULATION_BAND` per
 * mark above or below the head, which is what keeps the chord band from landing on them.
 */
export function articulations(font: MusicFont, anchor: ArticulationAnchor): SvgElement[] {
  const above = anchor.stem === 'down';
  const sign = above ? -1 : 1;
  const out: SvgElement[] = [];
  let edge = anchor.y + sign * (HEAD_HALF + ARTICULATION_GAP);
  let first = true;
  for (const mark of STACKED_ARTICULATIONS) {
    if (!anchor.marks.includes(mark) || !(mark in MARK_GLYPHS)) continue;
    const name = MARK_GLYPHS[mark as keyof typeof MARK_GLYPHS][above ? 'above' : 'below'];
    const box = font.box(name);
    const height = Math.abs(box.height);
    if (first) {
      const centre = edge + sign * (height / 2);
      const inStaff = centre >= anchor.staveY && centre <= anchor.staveY + units(4);
      if (inStaff) {
        const space = (centre - anchor.staveY - units(0.5)) / units(1);
        const snapped = anchor.staveY + units(0.5) + units(above ? Math.floor(space) : Math.ceil(space));
        edge = snapped - sign * (height / 2);
      }
      first = false;
    }
    out.push(font.element(name, anchor.x + anchor.width / 2 - font.width(name) / 2, edge));
    edge += sign * (height + ARTICULATION_GAP);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Jazz articulations (SIB2-309)
// ---------------------------------------------------------------------------

/** Air between a notehead's edge and the start of a scoop/plop, or the end of a fall/doit. */
const SIDE_MARK_GAP = units(0.25);

const SIDE_GLYPHS: Record<'scoop' | 'plop' | 'fall' | 'doit', MusicGlyphName> = {
  scoop: 'brassScoop',
  plop: 'brassPlop',
  fall: 'brassFallLipShort',
  doit: 'brassDoitShort',
};

/** The mark that leads into a note (scoop before plop) and the one that leaves it (fall before doit), if it has them. */
export function sideMarkGlyphs(marks: readonly Articulation[] | undefined): { lead: MusicGlyphName | null; tail: MusicGlyphName | null } {
  const found = (...names: ('scoop' | 'plop' | 'fall' | 'doit')[]): MusicGlyphName | null => {
    const name = names.find((candidate) => marks?.includes(candidate) === true);
    return name === undefined ? null : SIDE_GLYPHS[name];
  };
  return { lead: found('scoop', 'plop'), tail: found('fall', 'doit') };
}

/** Room a note's lead-in mark takes before its leftmost ink, and its tail mark after its rightmost (SIB2-309). */
export function sideMarkRoom(font: MusicFont, marks: readonly Articulation[] | undefined): { lead: number; tail: number } {
  const { lead, tail } = sideMarkGlyphs(marks);
  return {
    lead: lead === null ? 0 : font.width(lead) + SIDE_MARK_GAP,
    tail: tail === null ? 0 : font.width(tail) + SIDE_MARK_GAP,
  };
}

/**
 * A scoop or plop leads into the note from the left of its leftmost ink (`leadX`, the room spacing reserved) and a
 * fall or doit leaves it to the right of its rightmost (`tailX`), each glyph's origin on the head's own height: SMuFL
 * draws a scoop and a plop ending at their origin's baseline, and a fall and a doit starting from it, so no vertical
 * nudging is needed. A note keeps one of each side, the first in `scoop, plop` and `fall, doit` order.
 */
export function sideMarks(
  font: MusicFont,
  marks: readonly Articulation[],
  place: { leadX: number; tailX: number; y: number },
): SvgElement[] {
  const { lead, tail } = sideMarkGlyphs(marks);
  const out: SvgElement[] = [];
  if (lead !== null) out.push(font.element(lead, place.leadX, place.y));
  if (tail !== null) out.push(font.element(tail, place.tailX + SIDE_MARK_GAP, place.y));
  return out;
}
