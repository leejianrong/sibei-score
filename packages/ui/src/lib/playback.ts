import type { PlaybackPlan } from '@sibei/music';
import { effectiveGain, mixFor } from './mixer.js';
import type { Mix } from './mixer.js';

/**
 * Playing a `PlaybackPlan` through Web Audio (SIB2-304). The plan, not the browser, decides what sounds and when
 * (`@sibei/music` `playbackPlan`, shared with the MIDI export); this file only makes it audible and says which bar
 * is playing, so the sheet can draw a playhead. Plain oscillators: the sound is a stand-in until a sample player
 * lands. Each mixer channel (SIB2-312) has its own gain node, so mute, solo and volume change what is playing now;
 * a channel's sound is read when its notes are scheduled, so a new sound is heard from the next Play.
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
  /** Apply a changed mix to what is sounding now (gains only; a sound change waits for the next Play). */
  setMix(mix: Mix): void;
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

export function startPlayback(plan: PlaybackPlan, hooks: PlayerHooks, chosen: Mix = {}): Player {
  const context = new AudioContext();
  let mix = mixFor(plan.channels, chosen);
  const master = context.createGain();
  master.gain.value = 0.25;
  master.connect(context.destination);
  const origin = context.currentTime + 0.08;

  // One gain per channel between its notes and the master: the live mute, solo and volume.
  const channelGain = new Map<string, GainNode>();
  for (const channel of plan.channels) {
    const node = context.createGain();
    node.gain.value = effectiveGain(mix, channel.id);
    node.connect(master);
    channelGain.set(channel.id, node);
  }

  for (const note of plan.notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = mix[note.channel]?.sound ?? (note.voice === 'melody' ? 'triangle' : 'sine');
    oscillator.frequency.value = frequencyOf(note.midi);
    const start = origin + note.start;
    const end = start + Math.max(0.05, note.duration);
    // The loudness difference between a melody and the chord comp now lives in the channel's volume (`mixer.ts`).
    const level = 1;
    // A short attack and release so notes do not click.
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.01);
    gain.gain.setValueAtTime(level, Math.max(start + 0.01, end - 0.04));
    gain.gain.linearRampToValueAtTime(0, end);
    oscillator.connect(gain).connect(channelGain.get(note.channel) ?? master);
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
  return {
    stop: finish,
    setMix(next) {
      mix = mixFor(plan.channels, next);
      for (const [id, node] of channelGain) node.gain.setTargetAtTime(effectiveGain(mix, id), context.currentTime, 0.015);
    },
  };
}
