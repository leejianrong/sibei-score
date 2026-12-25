import {
  TICKS_PER_QUARTER,
  allStaves,
  barCapacity,
  barView,
  chordTones,
  itemTicks,
  pitchToMidi,
  voiceIndexes,
} from '@sibei/model';
import type { BarView, Score } from '@sibei/model';
import { parseChord } from './parse.js';
import type { ChordStructure } from './chord.js';

/**
 * A score as a timeline of sounding notes (SIB2-304): pure data a player turns into sound and the MIDI exporter
 * (SIB2-305) turns into a file. Plain TypeScript, no Web Audio and no Node, so it runs in the browser and is
 * testable without a speaker. It is a *view* for listening, never written back (ADR-0003): it does not change what
 * the score says.
 *
 * Decisions, each one a choice a listener would otherwise have to make:
 * - Repeats unfold: `repeat-start` .. `repeat-end` plays twice, and a bar with a 1st/2nd ending is played only on
 *   the pass it names. Navigation marks (D.S., coda) are ignored; they are not played yet.
 * - A tied note sounds once for its whole tied length.
 * - Chord symbols are comped as a held block of 3-4 tones below middle C, so a lead sheet is audible as harmony.
 * - Percussion staves are skipped for now.
 */

export interface PlaybackNote {
  /** Seconds from the start of the unfolded timeline. */
  start: number;
  duration: number;
  midi: number;
  voice: 'melody' | 'chord';
  /**
   * Which channel of the mixer this note belongs to (SIB2-312): a part's id for written music, `CHORD_CHANNEL` for the
   * comped chord symbols. Mute, solo, volume and sound are chosen per channel, so parts play independently.
   */
  channel: string;
  /** The score bar (index into `score.bars`) and the tick within it, for a cursor. */
  bar: number;
  onset: number;
}

/** The mixer channel of the comped chord symbols. Part ids are `part-N`, so this never collides with one. */
export const CHORD_CHANNEL = 'chords';

export interface PlaybackChannel {
  id: string;
  /** What the mixer calls it: the part's name, or `Chords`. */
  label: string;
  kind: 'part' | 'chords';
}

export interface PlaybackPlan {
  /** The channels that actually sound, in score order with chords last; a part with no notes to play is not listed. */
  channels: PlaybackChannel[];
  notes: PlaybackNote[];
  /** One entry per bar as played, in order (a repeated bar appears twice): where its first beat sounds. */
  bars: { bar: number; start: number; duration: number }[];
  duration: number;
}

export interface PlaybackOptions {
  /** Beats per minute of the quarter note; defaults to the score's tempo mark, else 120. */
  bpm?: number;
  chords?: boolean;
}

const DEFAULT_BPM = 120;

/** Bar indexes in the order they sound: repeats unfolded and endings chosen by pass. */
export function playbackOrder(score: Score): number[] {
  const bars = score.bars;
  const order: number[] = [];
  let i = 0;
  let start = 0;
  let pass = 1;
  // Hard stop: no document can legitimately unfold past a few times its own length.
  const limit = bars.length * 4 + 8;
  while (i < bars.length && order.length < limit) {
    const bar = bars[i]!;
    if (bar.startBarline === 'repeat-start') {
      if (i !== start) pass = 1;
      start = i;
    }
    const ending = bar.ending;
    if (ending !== null && !ending.numbers.includes(pass)) {
      // Skip this ending's bars when it is not this pass's.
      i += 1;
      continue;
    }
    order.push(i);
    if (bar.endBarline === 'repeat-end' && pass === 1) {
      pass = 2;
      i = start;
      continue;
    }
    if (bar.endBarline === 'repeat-end') pass = 1;
    i += 1;
  }
  return order;
}

/** Pitches (MIDI numbers) of a chord comp: root in the octave under middle C, then the guide tones above it. */
export function chordMidi(structure: ChordStructure): number[] {
  const rootPc = ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 } as const)[structure.root.step] + structure.root.alter;
  const root = 48 + ((rootPc + 12) % 12); // C3..B3
  const third =
    structure.suspension === 'sus2' ? 2 : structure.suspension === 'sus4' ? 5 : structure.triad === 'minor' || structure.triad === 'diminished' ? 3 : 4;
  const bent = structure.alterations.find((a) => a.degree === 5);
  const fifth = bent !== undefined ? 7 + bent.alter : structure.triad === 'diminished' ? 6 : structure.triad === 'augmented' ? 8 : 7;
  const seventh = structure.seventh === 'major' ? 11 : structure.seventh === 'diminished' ? 9 : structure.seventh === 'minor' ? 10 : structure.sixth ? 9 : null;
  const intervals = structure.power ? [0, 7] : [0, third, fifth];
  if (seventh !== null) intervals.push(seventh);
  let tones = intervals.map((n) => root + n);
  if (structure.bass !== null) {
    const bassPc = ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 } as const)[structure.bass.step] + structure.bass.alter;
    tones = [36 + ((bassPc + 12) % 12), ...tones.slice(1)];
  }
  return tones;
}

interface Sounding {
  onset: number;
  ticks: number;
  midis: number[];
}

/** One staff-voice's sounding notes in one bar, ties across bars left for the caller. */
function soundingIn(view: BarView): { sounding: Sounding; tieStart: boolean; tieStop: boolean }[] {
  const out: { sounding: Sounding; tieStart: boolean; tieStop: boolean }[] = [];
  for (const item of view.items) {
    if (item.kind !== 'note') continue;
    const tones = chordTones(item);
    out.push({
      sounding: { onset: item.onset, ticks: itemTicks(item, view), midis: tones.map((t) => pitchToMidi(t.pitch)) },
      tieStart: tones.some((t) => t.tie === 'start' || t.tie === 'both'),
      tieStop: tones.some((t) => t.tie === 'stop' || t.tie === 'both'),
    });
  }
  return out;
}

/** Quarter notes per minute the score's tempo mark asks for (its unit may not be a quarter); 120 with no mark. */
export function tempoBpm(score: Score): number {
  const tempo = score.meta.tempo;
  if (tempo === undefined) return DEFAULT_BPM;
  return tempo.bpm * (4 / tempo.unit.value) * (tempo.unit.dots === 1 ? 1.5 : 1);
}

export function playbackPlan(score: Score, options: PlaybackOptions = {}): PlaybackPlan {
  const bpm = options.bpm ?? tempoBpm(score);
  const secPerTick = 60 / bpm / TICKS_PER_QUARTER;
  const order = playbackOrder(score);
  const withChords = options.chords ?? true;

  const staves = allStaves(score).filter((staff) => staff.type !== 'percussion');
  const partOfStaff = new Map<string, { id: string; name: string }>();
  for (const part of score.parts) for (const staff of part.staves) partOfStaff.set(staff.id, { id: part.id, name: part.name });
  const notes: PlaybackNote[] = [];
  const bars: PlaybackPlan['bars'] = [];
  // Open ties, keyed by staff, voice and pitch: the note being lengthened.
  const open = new Map<string, PlaybackNote>();
  let cursor = 0;

  for (const barIndex of order) {
    const bar = score.bars[barIndex]!;
    const capacity = barCapacity(score.meta.time);
    const barStart = cursor;
    const first = barView(score, bar);
    // A pickup (bar 0) is shorter than a full bar: it lasts as long as its longest voice.
    let barTicks = capacity;
    if (bar.number === 0) {
      barTicks = Math.max(...staves.flatMap((s) => voiceIndexes(s).map((v) => {
        const view = barView(score, bar, { staff: s.id, voice: v });
        return view.items.reduce((m, it) => Math.max(m, it.onset + itemTicks(it, view)), 0);
      })), 0) || capacity;
    }
    for (const staff of staves) {
      for (const voice of voiceIndexes(staff)) {
        const view = barView(score, bar, { staff: staff.id, voice });
        for (const { sounding, tieStart, tieStop } of soundingIn(view)) {
          for (const midi of sounding.midis) {
            const key = `${staff.id}/${voice}/${midi}`;
            const existing = open.get(key);
            if (tieStop && existing !== undefined) {
              existing.duration += sounding.ticks * secPerTick;
              if (!tieStart) open.delete(key);
              continue;
            }
            const note: PlaybackNote = {
              start: barStart + sounding.onset * secPerTick,
              duration: sounding.ticks * secPerTick,
              midi,
              voice: 'melody',
              channel: partOfStaff.get(staff.id)?.id ?? 'part-1',
              bar: barIndex,
              onset: sounding.onset,
            };
            notes.push(note);
            if (tieStart) open.set(key, note);
          }
        }
      }
    }
    if (withChords) {
      const chords = [...first.chords].sort((a, b) => a.onset - b.onset);
      chords.forEach((entry, i) => {
        const parsed = parseChord(entry.text);
        const structure =
          parsed?.kind === 'chord' ? parsed.structure : parsed?.kind === 'alternate' ? parsed.chords[0] : undefined;
        if (structure === undefined) return;
        const end = chords[i + 1]?.onset ?? barTicks;
        for (const midi of chordMidi(structure)) {
          notes.push({
            start: barStart + entry.onset * secPerTick,
            duration: (end - entry.onset) * secPerTick,
            midi,
            voice: 'chord',
            channel: CHORD_CHANNEL,
            bar: barIndex,
            onset: entry.onset,
          });
        }
      });
    }
    bars.push({ bar: barIndex, start: barStart, duration: barTicks * secPerTick });
    cursor += barTicks * secPerTick;
  }
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const sounding = new Set(notes.map((note) => note.channel));
  const channels: PlaybackChannel[] = [
    // A part made by `score.create` has no name, so the mixer would show a blank row: call it Part N.
    ...score.parts.flatMap((part, index): PlaybackChannel[] =>
      sounding.has(part.id) ? [{ id: part.id, label: part.name.trim() === '' ? `Part ${index + 1}` : part.name, kind: 'part' }] : [],
    ),
    ...(sounding.has(CHORD_CHANNEL) ? [{ id: CHORD_CHANNEL, label: 'Chords', kind: 'chords' as const }] : []),
  ];
  return { channels, notes, bars, duration: cursor };
}
