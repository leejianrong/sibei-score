import { TICKS_PER_QUARTER } from '@sibei/model';
import type { Score } from '@sibei/model';
import { playbackPlan, tempoBpm } from '@sibei/music';

/**
 * A score as a Standard MIDI File (SIB2-305): format 1, 480 ticks per quarter (the model's own tick, so no
 * rescaling), a conductor track (tempo, time signature) and one track each for the melody and the comped chords.
 * A codec at the edge like MusicXML (ADR-0004): it reads the same unfolded timeline the browser plays
 * (`playbackPlan`, repeats and ties resolved), so what a DAW opens is what the app sounds. Notation that has no
 * sound (articulations, dynamics, lyrics) is not written; velocities are fixed.
 */

const MELODY_VELOCITY = 88;
const CHORD_VELOCITY = 56;

function vlq(value: number): number[] {
  let rest = Math.max(0, Math.round(value));
  const bytes = [rest & 0x7f];
  while ((rest >>= 7) > 0) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}

const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number): number[] => [(n >>> 8) & 255, n & 255];
/** Track names and chunk tags are written as ASCII; anything else becomes `?` (the title is a label, not the data). */
const text = (s: string): number[] => [...s].map((c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63));

function chunk(type: string, body: number[]): number[] {
  return [...text(type), ...u32(body.length), ...body];
}

interface TimedEvent {
  tick: number;
  /** Note-offs sort before note-ons at one tick, so a repeated pitch is released before it is struck again. */
  order: 0 | 1;
  bytes: number[];
}

function track(events: TimedEvent[], name: string, head: number[] = []): number[] {
  const label = text(name);
  const body: number[] = [0, 0xff, 0x03, ...vlq(label.length), ...label, ...head];
  let last = 0;
  for (const event of [...events].sort((a, b) => a.tick - b.tick || a.order - b.order)) {
    body.push(...vlq(event.tick - last), ...event.bytes);
    last = event.tick;
  }
  body.push(0, 0xff, 0x2f, 0);
  return chunk('MTrk', body);
}

export function scoreToMidi(score: Score): Uint8Array {
  const bpm = tempoBpm(score);
  // Seconds in the plan are at the mark's tempo, so ticks are seconds * bpm / 60 * 480.
  const toTick = (seconds: number): number => Math.round((seconds * bpm * TICKS_PER_QUARTER) / 60);
  const plan = playbackPlan(score);

  const lines: Record<'melody' | 'chord', TimedEvent[]> = { melody: [], chord: [] };
  for (const note of plan.notes) {
    const channel = note.voice === 'melody' ? 0 : 1;
    const velocity = note.voice === 'melody' ? MELODY_VELOCITY : CHORD_VELOCITY;
    const on = toTick(note.start);
    const off = Math.max(on + 1, toTick(note.start + note.duration));
    lines[note.voice].push(
      { tick: on, order: 1, bytes: [0x90 | channel, note.midi, velocity] },
      { tick: off, order: 0, bytes: [0x80 | channel, note.midi, 0] },
    );
  }

  const time = score.meta.time;
  const microsPerQuarter = Math.round(60_000_000 / bpm);
  const conductor = track([], 'Conductor', [
    0, 0xff, 0x51, 3, (microsPerQuarter >> 16) & 255, (microsPerQuarter >> 8) & 255, microsPerQuarter & 255,
    // Denominator is a power of two: 4 is 2, 8 is 3. 24 clocks per click, 8 thirty-seconds per quarter.
    0, 0xff, 0x58, 4, time.beats, Math.log2(time.beatValue), 24, 8,
  ]);
  const title = score.meta.title === '' ? 'Score' : score.meta.title;
  const bytes = [
    ...chunk('MThd', [...u16(1), ...u16(3), ...u16(TICKS_PER_QUARTER)]),
    ...conductor,
    ...track(lines.melody, title),
    ...track(lines.chord, 'Chords'),
  ];
  return Uint8Array.from(bytes);
}
