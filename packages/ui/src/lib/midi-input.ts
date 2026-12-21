import type { InputAction } from './note-input.js';

/**
 * A MIDI keyboard as note input (SIB2-306). Two pure helpers and one browser opener.
 *
 * Keys struck within `CHORD_WINDOW_MS` of each other are one chord: the first starts a note, the rest `add` to it,
 * the same two-step the keyboard's Shift+letter makes. A MIDI note-on with velocity 0 is a note-off and is ignored,
 * as is everything that is not a note (pedals, clock, pitch bend).
 */

export const CHORD_WINDOW_MS = 60;

/** The MIDI note number of a raw message if it is a note-on that sounds, else null. */
export function noteOnOf(data: ArrayLike<number>): number | null {
  const status = data[0];
  const note = data[1];
  const velocity = data[2];
  if (status === undefined || note === undefined || velocity === undefined) return null;
  if ((status & 0xf0) !== 0x90 || velocity === 0) return null;
  return note;
}

/** Turns timestamped key strikes into note-input actions, deciding which ones join the previous note as a chord. */
export function createChordGrouper(windowMs: number = CHORD_WINDOW_MS): (midi: number, timeMs: number) => InputAction {
  let lastTime = Number.NEGATIVE_INFINITY;
  return (midi, timeMs) => {
    const add = timeMs - lastTime <= windowMs;
    lastTime = timeMs;
    return { type: 'midi', midi, add };
  };
}

export function canListen(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
}

/**
 * Listen to every MIDI input until the returned function is called. Resolves to a no-op when the browser has no Web
 * MIDI or the person refuses access, so note input never depends on it.
 */
export async function listenToMidi(onaction: (action: InputAction) => void): Promise<() => void> {
  if (!canListen()) return () => undefined;
  let access: MIDIAccess;
  try {
    access = await navigator.requestMIDIAccess();
  } catch {
    return () => undefined;
  }
  const group = createChordGrouper();
  const handler = (event: MIDIMessageEvent): void => {
    const midi = event.data === null ? null : noteOnOf(event.data);
    if (midi !== null) onaction(group(midi, event.timeStamp));
  };
  const inputs = [...access.inputs.values()];
  for (const input of inputs) input.addEventListener('midimessage', handler as EventListener);
  return () => {
    for (const input of inputs) input.removeEventListener('midimessage', handler as EventListener);
  };
}
