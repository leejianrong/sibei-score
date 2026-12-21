import type { PlaybackPlan } from '@sibei/music';

/**
 * Playing a `PlaybackPlan` through Web Audio (SIB2-304). The plan, not the browser, decides what sounds and when
 * (`@sibei/music` `playbackPlan`, shared with the MIDI export); this file only makes it audible and says which bar
 * is playing, so the sheet can draw a playhead. Plain oscillators: the sound is a stand-in until a sample player
 * (SIB2-312) lands.
 */

/** The index into `plan.bars` that is sounding at `seconds`, or null before the start and after the end. */
export function barAtTime(plan: PlaybackPlan, seconds: number): number | null {
  if (seconds < 0) return null;
  for (let i = 0; i < plan.bars.length; i += 1) {
    const bar = plan.bars[i]!;
    if (seconds < bar.start + bar.duration) return i;
  }
  return null;
}

export const frequencyOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

export interface Player {
  stop(): void;
}

export interface PlayerHooks {
  /** The score bar (index into `score.bars`) now sounding. Called when it changes. */
  onbar(scoreBar: number): void;
  /** Playback finished by itself or was stopped. */
  onend(): void;
}

/** Whether this browser can play at all (a headless or locked-down one may not). */
export function canPlay(): boolean {
  return typeof AudioContext !== 'undefined';
}

export function startPlayback(plan: PlaybackPlan, hooks: PlayerHooks): Player {
  const context = new AudioContext();
  const master = context.createGain();
  master.gain.value = 0.25;
  master.connect(context.destination);
  const origin = context.currentTime + 0.08;

  for (const note of plan.notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = note.voice === 'melody' ? 'triangle' : 'sine';
    oscillator.frequency.value = frequencyOf(note.midi);
    const start = origin + note.start;
    const end = start + Math.max(0.05, note.duration);
    const level = note.voice === 'melody' ? 0.9 : 0.35;
    // A short attack and release so notes do not click.
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.01);
    gain.gain.setValueAtTime(level, Math.max(start + 0.01, end - 0.04));
    gain.gain.linearRampToValueAtTime(0, end);
    oscillator.connect(gain).connect(master);
    oscillator.start(start);
    oscillator.stop(end + 0.01);
  }

  let frame = 0;
  let last: number | null = null;
  let finished = false;
  const finish = (): void => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(frame);
    void context.close();
    hooks.onend();
  };
  const tick = (): void => {
    const now = context.currentTime - origin;
    if (now >= plan.duration) return finish();
    const at = barAtTime(plan, now);
    if (at !== last) {
      last = at;
      if (at !== null) hooks.onbar(plan.bars[at]!.bar);
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return { stop: finish };
}
