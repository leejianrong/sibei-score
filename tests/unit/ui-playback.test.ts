import { describe, expect, it } from 'vitest';
import type { PlaybackPlan } from '@sibei/music';
import { barAtTime, frequencyOf } from '../../packages/ui/src/lib/playback.js';

const plan: PlaybackPlan = {
  channels: [],
  notes: [],
  bars: [
    { bar: 0, start: 0, duration: 2 },
    { bar: 1, start: 2, duration: 2 },
    { bar: 0, start: 4, duration: 2 }, // a repeat: score bar 0 sounds again
  ],
  duration: 6,
};

describe('barAtTime', () => {
  it('names the bar sounding at a moment, in played order', () => {
    expect(barAtTime(plan, 0)).toBe(0);
    expect(barAtTime(plan, 1.99)).toBe(0);
    expect(barAtTime(plan, 2)).toBe(1);
    expect(barAtTime(plan, 4.5)).toBe(2);
  });
  it('is null before the start and after the end', () => {
    expect(barAtTime(plan, -0.1)).toBeNull();
    expect(barAtTime(plan, 6)).toBeNull();
  });
});

describe('frequencyOf', () => {
  it('puts A4 at 440 and doubles each octave', () => {
    expect(frequencyOf(69)).toBe(440);
    expect(frequencyOf(81)).toBeCloseTo(880);
  });
});
