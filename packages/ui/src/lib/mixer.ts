import type { PlaybackChannel } from '@sibei/music';

/**
 * The playback mixer (SIB2-312): mute, solo, volume and sound per channel (a part, or the comped chords). It is a
 * way of listening, not part of the score, so it is never an op: it lives in this browser, per chart, like the Face
 * and Paper choices. The maths is here, pure, so it can be tested without a speaker.
 */

/**
 * The sounds on offer. There is no sample player: each is a Web Audio oscillator timbre, so they are stand-ins for
 * an instrument ("Soft" for a flute or a vocal line, "Buzzy" for a reed) and the panel says so.
 */
export const SOUNDS = [
  { id: 'triangle', label: 'Soft' },
  { id: 'sine', label: 'Pure' },
  { id: 'square', label: 'Hollow' },
  { id: 'sawtooth', label: 'Buzzy' },
] as const;

export type SoundId = (typeof SOUNDS)[number]['id'];

export interface ChannelMix {
  mute: boolean;
  solo: boolean;
  /** 0 (silent) to 1 (full). */
  volume: number;
  sound: SoundId;
}

export type Mix = Record<string, ChannelMix>;

/** What a channel sounds like before anyone chooses: written music soft and loud, the chord comp pure and low. */
export function defaultChannel(channel: PlaybackChannel): ChannelMix {
  return channel.kind === 'chords'
    ? { mute: false, solo: false, volume: 0.4, sound: 'sine' }
    : { mute: false, solo: false, volume: 0.9, sound: 'triangle' };
}

/** A mix for exactly these channels: what was chosen is kept, anything new gets its default, anything gone is dropped. */
export function mixFor(channels: readonly PlaybackChannel[], chosen: Mix = {}): Mix {
  const mix: Mix = {};
  for (const channel of channels) mix[channel.id] = sanitise(chosen[channel.id], defaultChannel(channel));
  return mix;
}

function sanitise(value: Partial<ChannelMix> | undefined, fallback: ChannelMix): ChannelMix {
  if (value === undefined || value === null || typeof value !== 'object') return fallback;
  const volume = typeof value.volume === 'number' && Number.isFinite(value.volume) ? Math.min(1, Math.max(0, value.volume)) : fallback.volume;
  const sound = SOUNDS.some((s) => s.id === value.sound) ? (value.sound as SoundId) : fallback.sound;
  return { mute: value.mute === true, solo: value.solo === true, volume, sound };
}

/**
 * The gain a channel actually plays at: 0 when muted, or when something else is soloed and this is not, otherwise its
 * volume. Solo beats mute only in the sense that a soloed channel that is also muted stays silent (mute is the
 * stronger word), which is what a desk does.
 */
export function effectiveGain(mix: Mix, id: string): number {
  const channel = mix[id];
  if (channel === undefined) return 0;
  if (channel.mute) return 0;
  const anySolo = Object.values(mix).some((c) => c.solo);
  if (anySolo && !channel.solo) return 0;
  return channel.volume;
}

const KEY = (scoreId: string): string => `sibei.mixer.${scoreId}`;

/** The mix this browser kept for a chart, or `{}`; a missing, unreadable or hand-edited value is simply no choice. */
export function loadMix(scoreId: string, storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): Mix {
  try {
    const raw = storage?.getItem(KEY(scoreId));
    if (raw === null || raw === undefined) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Mix) : {};
  } catch {
    return {};
  }
}

export function saveMix(scoreId: string, mix: Mix, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): void {
  try {
    storage?.setItem(KEY(scoreId), JSON.stringify(mix));
  } catch {
    // A full or blocked store only means the choice is not remembered.
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
