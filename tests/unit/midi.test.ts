import { describe, expect, it } from 'vitest';
import { makeBar, makeChord, makeNote, makeScore, parsePitch } from '@sibei/model';
import { scoreToMidi } from '@sibei/codec';

const quarter = { value: 4, dots: 0 } as const;

/** Walk a track chunk's events as [absolute tick, status byte, data...]. */
function events(bytes: Uint8Array, from: number): { end: number; list: number[][] } {
  const length = (bytes[from + 4]! << 24) | (bytes[from + 5]! << 16) | (bytes[from + 6]! << 8) | bytes[from + 7]!;
  let i = from + 8;
  const end = i + length;
  let tick = 0;
  const list: number[][] = [];
  while (i < end) {
    let delta = 0;
    for (;;) {
      const b = bytes[i++]!;
      delta = (delta << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    tick += delta;
    const status = bytes[i++]!;
    if (status === 0xff) {
      const type = bytes[i++]!;
      const len = bytes[i++]!;
      list.push([tick, 0xff, type, ...bytes.slice(i, i + len)]);
      i += len;
    } else {
      list.push([tick, status, bytes[i]!, bytes[i + 1]!]);
      i += 2;
    }
  }
  return { end, list };
}

describe('scoreToMidi', () => {
  const score = makeScore({
    id: 's',
    title: 'Tune',
    bars: [
      makeBar({
        id: 'b1',
        number: 1,
        items: [0, 1].map((i) => makeNote({ id: `n${i}`, onset: i * 480, duration: quarter, pitch: parsePitch('C4') })),
        chords: [makeChord({ id: 'c', onset: 0, text: 'C' })],
      }),
    ],
  });
  const bytes = scoreToMidi(score);

  it('writes a format-1 header with three tracks at 480 per quarter', () => {
    expect(Buffer.from(bytes.slice(0, 4)).toString('ascii')).toBe('MThd');
    expect([...bytes.slice(8, 14)]).toEqual([0, 1, 0, 3, 0x01, 0xe0]);
  });

  it('puts tempo and time signature in the conductor track', () => {
    const conductor = events(bytes, 14).list;
    expect(conductor.find((e) => e[2] === 0x51)!.slice(3)).toEqual([0x07, 0xa1, 0x20]); // 500000 us = 120 bpm
    expect(conductor.find((e) => e[2] === 0x58)!.slice(3)).toEqual([4, 2, 24, 8]);
  });

  it('writes each note as an on and a later off, in tick order', () => {
    const first = events(bytes, 14);
    const melody = events(bytes, first.end).list.filter((e) => e[1] !== 0xff);
    expect(melody.map((e) => [e[0], e[1], e[2]])).toEqual([
      [0, 0x90, 60],
      [480, 0x80, 60],
      [480, 0x90, 60],
      [960, 0x80, 60],
    ]);
  });

  it('writes the chord on its own channel', () => {
    const first = events(bytes, 14);
    const second = events(bytes, first.end);
    const chords = events(bytes, second.end).list.filter((e) => (e[1]! & 0xf0) === 0x90);
    expect(chords.map((e) => e[2])).toEqual([48, 52, 55]);
    expect(chords.every((e) => (e[1]! & 0x0f) === 1)).toBe(true);
  });
});
