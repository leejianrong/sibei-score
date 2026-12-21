import { describe, expect, it } from 'vitest';
import { applyOperation } from '@sibei/api';
import type { Operation } from '@sibei/api';
import { barViews, formatPitch } from '@sibei/model';
import type { Score } from '@sibei/model';
import type { InputAction } from '../../packages/ui/src/lib/note-input.js';
import { createChordGrouper, noteOnOf } from '../../packages/ui/src/lib/midi-input.js';
import { inputContext, startInput, stepInput } from '../../packages/ui/src/lib/note-input.js';

describe('noteOnOf', () => {
  it('reads a sounding note-on on any channel', () => {
    expect(noteOnOf([0x90, 60, 90])).toBe(60);
    expect(noteOnOf([0x93, 72, 1])).toBe(72);
  });
  it('ignores note-off, velocity-0 note-on and non-note messages', () => {
    expect(noteOnOf([0x80, 60, 64])).toBeNull();
    expect(noteOnOf([0x90, 60, 0])).toBeNull();
    expect(noteOnOf([0xb0, 64, 127])).toBeNull();
    expect(noteOnOf([0x90])).toBeNull();
  });
});

describe('createChordGrouper', () => {
  it('joins strikes within the window to the first and starts a new note after it', () => {
    const group = createChordGrouper(60);
    expect(group(60, 1000)).toMatchObject({ midi: 60, add: false });
    expect(group(64, 1020)).toMatchObject({ midi: 64, add: true });
    expect(group(67, 1050)).toMatchObject({ midi: 67, add: true });
    expect(group(62, 1500)).toMatchObject({ midi: 62, add: false });
  });
});

function played(actions: InputAction[], key?: { tonic: 'F'; alter: 0; mode: 'major' }): string[] {
  let score: Score = applyOperation(null, {
    type: 'score.create',
    payload: { id: 'mi', barCount: 2, ...(key === undefined ? {} : { key }) },
  } as Operation).score;
  let state = startInput(inputContext(score), { staff: 1, voice: 1 });
  for (const action of actions) {
    const result = stepInput(state, action, inputContext(score));
    for (const op of result.ops) score = applyOperation(score, op).score;
    state = result.state;
  }
  return barViews(score)[0]!.items.map((item) => (item.kind === 'note' ? formatPitch(item.pitch) : 'rest'));
}

describe('a midi action in note input', () => {
  it('enters the struck pitch, octave and all, and steps on', () => {
    expect(played([{ type: 'midi', midi: 60, add: false }, { type: 'midi', midi: 74, add: false }])).toEqual(['C4', 'D5']);
  });
  it('spells a black key by the key signature', () => {
    expect(played([{ type: 'midi', midi: 70, add: false }], { tonic: 'F', alter: 0, mode: 'major' })).toEqual(['Bb4']);
  });
  it('stacks an add onto the last note as a chord instead of stepping on', () => {
    expect(played([{ type: 'midi', midi: 60, add: false }, { type: 'midi', midi: 64, add: true }])).toEqual(['C4']);
  });
});
