import {
  DIAGRAM_FRETS,
  DIAGRAM_FRET_GAP,
  DIAGRAM_HEIGHT,
  DIAGRAM_MARKER_ROW,
  DIAGRAM_STRING_GAP,
  DIAGRAM_WIDTH,
} from '@sibei/layout';
import type { GuitarVoicing } from '@sibei/music';
import { el } from './svg.js';
import type { SvgElement } from './svg.js';

/**
 * A guitar chord diagram (SIB2-311): six strings, four frets, a dot per fretted string, `o` over an open one and `x`
 * over a muted one, and the fret number beside it when the window does not start at the nut. Plain strokes and circles
 * and no text but that label, placed by the numbers `layout` reserved the band with (`DIAGRAM_*`), never measured
 * (ADR-0015). `x` is the left string, `bottom` the foot of the grid.
 */

/** Room to the right of the grid for the `5fr` label, so a neighbouring chord is not pushed onto it. */
export const DIAGRAM_LABEL_ROOM = 15;

/** The horizontal room a diagram takes, label included. */
export function diagramWidth(voicing: GuitarVoicing): number {
  return DIAGRAM_WIDTH + (voicing.baseFret > 1 ? DIAGRAM_LABEL_ROOM : 0);
}

const INK = '#000000';
const DOT_RADIUS = 1.9;
const MARKER_RADIUS = 1.4;

export function chordDiagram(voicing: GuitarVoicing, x: number, bottom: number): SvgElement {
  const top = bottom - DIAGRAM_HEIGHT;
  const gridTop = top + DIAGRAM_MARKER_ROW;
  const gridBottom = gridTop + DIAGRAM_FRETS * DIAGRAM_FRET_GAP;
  const stringX = (string: number): number => x + string * DIAGRAM_STRING_GAP;
  const parts: SvgElement[] = [];

  for (let string = 0; string < 6; string += 1) {
    parts.push(el('line', { x1: stringX(string), y1: gridTop, x2: stringX(string), y2: gridBottom, stroke: INK, 'stroke-width': 0.5 }));
  }
  for (let fret = 0; fret <= DIAGRAM_FRETS; fret += 1) {
    const y = gridTop + fret * DIAGRAM_FRET_GAP;
    // The nut is the heavy top line, and only when the window starts at the first fret.
    const nut = fret === 0 && voicing.baseFret === 1;
    parts.push(el('line', { x1: x, y1: y, x2: x + DIAGRAM_WIDTH, y2: y, stroke: INK, 'stroke-width': nut ? 1.8 : 0.5 }));
  }

  const markerY = top + DIAGRAM_MARKER_ROW / 2;
  voicing.frets.forEach((fret, string) => {
    const sx = stringX(string);
    if (fret === null) {
      const r = MARKER_RADIUS;
      parts.push(
        el('line', { x1: sx - r, y1: markerY - r, x2: sx + r, y2: markerY + r, stroke: INK, 'stroke-width': 0.7 }),
        el('line', { x1: sx - r, y1: markerY + r, x2: sx + r, y2: markerY - r, stroke: INK, 'stroke-width': 0.7 }),
      );
    } else if (fret === 0) {
      parts.push(el('circle', { cx: sx, cy: markerY, r: MARKER_RADIUS, fill: 'none', stroke: INK, 'stroke-width': 0.7 }));
    } else {
      const row = fret - voicing.baseFret;
      parts.push(el('circle', { cx: sx, cy: gridTop + (row + 0.5) * DIAGRAM_FRET_GAP, r: DOT_RADIUS, fill: INK }));
    }
  });

  if (voicing.baseFret > 1) {
    parts.push({
      name: 'text',
      attrs: {
        x: x + DIAGRAM_WIDTH + 4.5,
        y: gridTop + DIAGRAM_FRET_GAP * 0.5 + 2.2,
        'font-family': 'serif',
        'font-size': '6.5px',
        fill: INK,
        stroke: 'none',
        'text-anchor': 'start',
      },
      children: [],
      text: [`${voicing.baseFret}fr`],
    });
  }

  return el('g', { class: 'se-diagram' }, parts);
}
