import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BINDINGS,
  chartActionFor,
  chordOfEvent,
  chordsOf,
  conflictFor,
  formatChord,
  parseChord,
  resetAllShortcuts,
  resetShortcut,
  setShortcut,
  useShortcutStorage,
} from '@sibei/ui';

/** SIB2-308: shortcuts are chord texts that can be rebound, refused on a clash, stored, and read back. */

function memory(initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (key) => data[key] ?? null, setItem: (key, value) => void (data[key] = value) };
}
const press = (key: string, mods: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

let store: ReturnType<typeof memory>;
beforeEach(() => {
  store = memory();
  useShortcutStorage(store);
});
afterEach(() => useShortcutStorage(undefined));

describe('chords', () => {
  it('parse, print and show consistently', () => {
    expect(parseChord('mod+shift+z')).toEqual({ key: 'Z', mod: true, alt: false, shift: true });
    expect(parseChord('Ctrl+Y')).toEqual(parseChord('Mod+Y'));
    expect(parseChord('Space')?.key).toBe('Space');
    expect(parseChord('Shift')).toBeNull();
    expect(parseChord('Bogus+K')).toBeNull();
    expect(formatChord('Mod+Shift+Z')).toBe('Ctrl/⌘ Shift Z');
    expect(formatChord('Mod+ArrowRight')).toBe('Ctrl/⌘ →');
  });

  it('capture what was pressed, ignoring a lone modifier and the shift a symbol carries', () => {
    expect(chordOfEvent(press('Shift', { shiftKey: true }))).toBeNull();
    expect(chordOfEvent(press('?', { shiftKey: true }))).toBe('?');
    expect(chordOfEvent(press('z', { ctrlKey: true, shiftKey: true }))).toBe('Mod+Shift+Z');
    expect(chordOfEvent(press(' '))).toBe('Space');
  });
});

describe('rebinding', () => {
  it('moves an action to a new key, and the old key stops meaning it', () => {
    expect(chartActionFor(press('n'), false)).toBe('note-input');
    expect(setShortcut('note-input', ['I'])).toEqual({ ok: true });
    expect(chartActionFor(press('i'), false)).toBe('note-input');
    expect(chartActionFor(press('n'), false)).toBeNull();
    expect(BINDINGS.find((binding) => binding.action === 'note-input')!.keys).toBe('I');
    resetShortcut('note-input');
    expect(chartActionFor(press('n'), false)).toBe('note-input');
  });

  it('refuses a key another action has, and says which', () => {
    const result = setShortcut('note-input', ['Space']);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/Space already play/i);
    expect(conflictFor('Mod+Z', 'play')).toBe('undo');
    expect(chordsOf('note-input')).toEqual(['N']);
  });

  it('refuses text that is not a key', () => {
    expect(setShortcut('play', ['Mod+'])).toEqual({ ok: false, reason: '"Mod+" is not a key' });
  });

  it('keeps the note-input claim: only undo, redo, help and the palette work inside it', () => {
    setShortcut('play', ['P']);
    expect(chartActionFor(press('p'), true)).toBeNull();
    expect(chartActionFor(press('k', { ctrlKey: true }), true)).toBe('palette');
  });

  it('survives a reload through storage, and reset all returns every default', () => {
    setShortcut('note-input', ['I']);
    const saved = store.data['sibei.shortcuts']!;
    expect(JSON.parse(saved)).toEqual({ 'note-input': ['I'] });
    useShortcutStorage(memory({ 'sibei.shortcuts': saved }));
    expect(chartActionFor(press('i'), false)).toBe('note-input');
    resetAllShortcuts();
    expect(chartActionFor(press('n'), false)).toBe('note-input');
  });

  it('ignores stored settings it cannot use', () => {
    useShortcutStorage(memory({ 'sibei.shortcuts': JSON.stringify({ play: ['Mod+'], nonsense: ['X'], undo: 7 }) }));
    expect(chordsOf('undo')).toEqual(['Mod+Z']);
    expect(chordsOf('play')).toEqual([]);
    useShortcutStorage(memory({ 'sibei.shortcuts': '{not json' }));
    expect(chordsOf('play')).toEqual(['Space']);
  });
});
