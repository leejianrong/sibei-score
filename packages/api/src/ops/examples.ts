import type { Operation, OperationType } from './operations.js';

/**
 * One worked call per client-submittable operation (SIB2-291), the source `docs/llm-guide.md` is generated
 * from and `tests/unit/op-examples.test.ts` holds true: every verb in `OPERATION_TYPES` must have an entry
 * here (a new verb without one fails the build), and each entry's `setup` then `call` is applied to a fresh
 * four-bar score to prove the example is not stale. An LLM learns a verb from a working call, so an example
 * the applier refuses would teach the wrong thing.
 */
export interface OperationExample {
  /** One line: what the verb does, in the words a person would ask for it. */
  summary: string;
  /** Operations applied first, to give the call something to act on. Empty when a bare score is enough. */
  setup?: readonly Operation[];
  /** The call itself, exactly as an agent would send it. */
  call: Operation;
}

const q = { value: 4, dots: 0 } as const;
const note = (target: string, pitch: string): Operation => ({ type: 'note.add', target, payload: { pitch, duration: q } });

export const OPERATION_EXAMPLES: Record<Exclude<OperationType, 'score.import'>, OperationExample> = {
  'score.create': {
    summary: 'Create a chart (always the first operation of a create batch).',
    call: { type: 'score.create', payload: { id: 'blue-bossa', title: 'Blue Bossa', barCount: 16 } },
  },
  'meta.set': { summary: 'Set the title block: title, composer, subtitle, arranger.', call: { type: 'meta.set', payload: { title: 'Autumn Leaves', composer: 'J. Kosma' } } },
  'note.add': { summary: 'Add a note at a beat.', call: note('bar1.beat1', 'Eb5') },
  'note.set': { summary: 'Change a note (pitch, duration, accidental).', setup: [note('bar1.beat1', 'C5')], call: { type: 'note.set', target: 'bar1.n1', payload: { pitch: 'D5' } } },
  'note.rm': { summary: 'Remove a note (a rest takes its place).', setup: [note('bar1.beat1', 'C5')], call: { type: 'note.rm', target: 'bar1.n1' } },
  'note.move': {
    summary: 'Move a note to another staff, keeping its id.',
    setup: [note('bar1.beat1', 'C3'), { type: 'staff.add', payload: { clef: 'bass' } }],
    call: { type: 'note.move', target: 's1.bar1.n1', payload: { to: 's2' } },
  },
  'hand.move': {
    summary: 'Move a bar range between the hands of a grand staff.',
    setup: [note('bar1.beat1', 'C3'), { type: 'staff.add', payload: { clef: 'bass' } }],
    call: { type: 'hand.move', payload: { from: 's1', to: 's2', first: 1, last: 1 } },
  },
  'range.paste': {
    summary: 'Paste a clip (the JSON `sbscore range copy` prints) at a beat.',
    call: { type: 'range.paste', target: 'bar3.beat1', payload: {
        clip: {
          format: 'sibei-clip',
          version: 1,
          time: { beats: 4, beatValue: 4 },
          key: { tonic: 'C', alter: 0, mode: 'major' },
          ticks: 1920,
          voices: [],
          spanners: [],
        } as never,
      } },
  },
  'range.clear': { summary: 'Empty a bar range of notes (and chords with harmony: true).', setup: [note('bar1.beat1', 'C5')], call: { type: 'range.clear', payload: { staff: 's1', first: 1, last: 2, harmony: true } } },
  'rest.add': { summary: 'Add a rest at a beat.', call: { type: 'rest.add', target: 'bar1.beat1', payload: { duration: q } } },
  'rest.rm': { summary: 'Remove a rest.', setup: [{ type: 'rest.add', target: 'bar1.beat1', payload: { duration: q } }], call: { type: 'rest.rm', target: 'bar1.n1' } },
  'chord.set': { summary: 'Put a chord symbol at a beat (replaces one already there).', call: { type: 'chord.set', target: 'bar1.beat1', payload: { text: 'Dm7b5' } } },
  'chord.rm': { summary: 'Remove the chord symbol at a beat.', setup: [{ type: 'chord.set', target: 'bar1.beat1', payload: { text: 'G7' } }], call: { type: 'chord.rm', target: 'bar1.beat1' } },
  'text.set': { summary: 'Put a text direction (e.g. "swing") at a beat.', call: { type: 'text.set', target: 'bar1.beat1', payload: { text: 'Swing' } } },
  'nudge.set': { summary: 'Move a chord symbol by hand: staff spaces right and down (0, 0 puts it back).', setup: [{ type: 'chord.set', target: 'bar1.beat1', payload: { text: 'G7' } }], call: { type: 'nudge.set', target: 'bar1.beat1', payload: { dx: 1.5, dy: -1 } } },
  'text.rm': { summary: 'Remove a text direction.', setup: [{ type: 'text.set', target: 'bar1.beat1', payload: { text: 'Swing' } }], call: { type: 'text.rm', target: 'bar1.beat1' } },
  transpose: { summary: 'Transpose the whole chart to a new key.', call: { type: 'transpose', payload: { to: { tonic: 'B', alter: -1, mode: 'major' } } } },
  'section.set': { summary: 'Mark a bar as the start of a section with a rehearsal letter.', call: { type: 'section.set', target: 'bar1', payload: { letter: 'A', name: 'Head' } } },
  'section.rm': { summary: 'Remove the section mark on a bar.', setup: [{ type: 'section.set', target: 'bar1', payload: { letter: 'A' } }], call: { type: 'section.rm', target: 'bar1' } },
  'barline.set': { summary: 'Set a bar\'s start/end barline: repeat, double, final.', call: { type: 'barline.set', target: 'bar4', payload: { end: 'repeat-end' } } },
  'ending.set': { summary: 'Mark a bar as part of a 1st/2nd ending.', call: { type: 'ending.set', target: 'bar3', payload: { numbers: [1], role: 'start-stop' } } },
  'partview.set': { summary: 'Save a part view: a name, an instrument, and bars to a line of its own.', call: { type: 'partview.set', payload: { name: 'Alto sax', instrument: 'eb-alto', barsPerSystem: 8 } } },
  'partview.rm': { summary: 'Remove a saved part view.', setup: [{ type: 'partview.set', payload: { name: 'Alto sax', instrument: 'eb-alto' } }], call: { type: 'partview.rm', payload: { name: 'Alto sax' } } },
  'ending.rm': { summary: 'Remove an ending mark.', setup: [{ type: 'ending.set', target: 'bar3', payload: { numbers: [1], role: 'start-stop' } }], call: { type: 'ending.rm', target: 'bar3' } },
  'tuplet.set': { summary: 'Group the next notes into a tuplet (a triplet is actual 3, normal 2).', setup: [note('bar1.beat1', 'C5')], call: { type: 'tuplet.set', target: 'bar1.n1', payload: { actual: 3, normal: 2, count: 1 } } },
  'tuplet.rm': { summary: 'Ungroup a tuplet.', setup: [note('bar1.beat1', 'C5'), { type: 'tuplet.set', target: 'bar1.n1', payload: { actual: 3, normal: 2, count: 1 } }], call: { type: 'tuplet.rm', target: 'bar1.n1' } },
  'break.set': { summary: 'Force a line break after a bar (kind "join" forbids one).', call: { type: 'break.set', target: 'bar2', payload: { kind: 'after' } } },
  'break.rm': { summary: 'Remove a forced break.', setup: [{ type: 'break.set', target: 'bar2', payload: { kind: 'after' } }], call: { type: 'break.rm', target: 'bar2' } },
  'nav.set': { summary: 'Add a navigation mark: segno, coda, D.S., D.C., Fine.', call: { type: 'nav.set', target: 'bar1', payload: { kind: 'segno' } } },
  'nav.rm': { summary: 'Remove a navigation mark.', setup: [{ type: 'nav.set', target: 'bar1', payload: { kind: 'segno' } }], call: { type: 'nav.rm', target: 'bar1' } },
  'fermata.set': { summary: 'Put a fermata on a note.', setup: [note('bar1.beat1', 'C5')], call: { type: 'fermata.set', target: 'bar1.n1' } },
  'fermata.rm': { summary: 'Remove a fermata.', setup: [note('bar1.beat1', 'C5'), { type: 'fermata.set', target: 'bar1.n1' }], call: { type: 'fermata.rm', target: 'bar1.n1' } },
  'slur.set': { summary: 'Slur from a note to a later note.', setup: [note('bar1.beat1', 'C5'), note('bar1.beat2', 'D5')], call: { type: 'slur.set', target: 'bar1.n1', payload: { to: 'bar1.n2' } } },
  'slur.rm': { summary: 'Remove the slur starting at a note.', setup: [note('bar1.beat1', 'C5'), note('bar1.beat2', 'D5'), { type: 'slur.set', target: 'bar1.n1', payload: { to: 'bar1.n2' } }], call: { type: 'slur.rm', target: 'bar1.n1' } },
  'ottava.set': { summary: 'Play a run an octave up or down (8va/8vb).', setup: [note('bar1.beat1', 'C5'), note('bar1.beat2', 'D5')], call: { type: 'ottava.set', target: 'bar1.n1', payload: { to: 'bar1.n2', shift: 'up' } } },
  'ottava.rm': { summary: 'Remove an ottava.', setup: [note('bar1.beat1', 'C5'), note('bar1.beat2', 'D5'), { type: 'ottava.set', target: 'bar1.n1', payload: { to: 'bar1.n2', shift: 'up' } }], call: { type: 'ottava.rm', target: 'bar1.n1' } },
  'lyric.set': { summary: 'Set one syllable of lyric under a note.', setup: [note('bar1.beat1', 'C5')], call: { type: 'lyric.set', target: 'bar1.n1', payload: { text: 'Au', syllabic: 'begin' } } },
  'lyric.rm': { summary: 'Remove a note\'s lyric.', setup: [note('bar1.beat1', 'C5'), { type: 'lyric.set', target: 'bar1.n1', payload: { text: 'Au' } }], call: { type: 'lyric.rm', target: 'bar1.n1' } },
  'lyrics.set': { summary: 'Distribute lyrics over a bar range: spaces split words, hyphens syllables, _ holds a note.', setup: [note('bar1.beat1', 'C5'), note('bar1.beat2', 'D5')], call: { type: 'lyrics.set', payload: { first: 1, last: 1, text: 'au-tumn' } } },
  'dynamic.set': { summary: 'Mark a note with a dynamic (pp, mf, ff...).', setup: [note('bar1.beat1', 'C5')], call: { type: 'dynamic.set', target: 'bar1.n1', payload: { value: 'mf' } } },
  'dynamic.rm': { summary: 'Remove a dynamic.', setup: [note('bar1.beat1', 'C5'), { type: 'dynamic.set', target: 'bar1.n1', payload: { value: 'mf' } }], call: { type: 'dynamic.rm', target: 'bar1.n1' } },
  'hairpin.set': { summary: 'Crescendo or diminuendo from a note to a later note.', setup: [note('bar1.beat1', 'C5'), note('bar1.beat2', 'D5')], call: { type: 'hairpin.set', target: 'bar1.n1', payload: { to: 'bar1.n2', shape: 'crescendo' } } },
  'hairpin.rm': { summary: 'Remove a hairpin.', setup: [note('bar1.beat1', 'C5'), note('bar1.beat2', 'D5'), { type: 'hairpin.set', target: 'bar1.n1', payload: { to: 'bar1.n2', shape: 'crescendo' } }], call: { type: 'hairpin.rm', target: 'bar1.n1' } },
  'grace.add': { summary: 'Add a grace note before a note.', setup: [note('bar1.beat1', 'C5')], call: { type: 'grace.add', target: 'bar1.n1', payload: { pitch: 'D5', value: 8, slashed: true } } },
  'grace.rm': { summary: 'Remove a grace note.', setup: [note('bar1.beat1', 'C5'), { type: 'grace.add', target: 'bar1.n1', payload: { pitch: 'D5' } }], call: { type: 'grace.rm', target: 'bar1.n1' } },
  'bar.add': { summary: 'Append bars (or insert at a bar).', call: { type: 'bar.add', payload: { count: 4 } } },
  'bar.rm': { summary: 'Delete a bar.', call: { type: 'bar.rm', target: 'bar4' } },
  'part.add': { summary: 'Add an instrument part.', call: { type: 'part.add', payload: { name: 'Bass', instrument: 32 } } },
  'part.rm': { summary: 'Remove a part (`force` if it holds notation).', setup: [{ type: 'part.add', payload: { name: 'Bass' } }], call: { type: 'part.rm', target: 'p2' } },
  'staff.add': { summary: 'Add a staff to a part.', call: { type: 'staff.add', payload: { clef: 'bass' } } },
  'staff.rm': { summary: 'Remove a staff (`force` if it holds notation).', setup: [{ type: 'staff.add', payload: { clef: 'bass' } }], call: { type: 'staff.rm', target: 's2' } },
  'voice.add': { summary: 'Add a second voice to a staff.', call: { type: 'voice.add', target: 's1' } },
  'voice.rm': { summary: 'Remove a voice.', setup: [{ type: 'voice.add', target: 's1' }], call: { type: 'voice.rm', target: 's1.v2' } },
  'clef.set': { summary: 'Set a staff\'s clef, or change it at a bar.', call: { type: 'clef.set', target: 's1.bar3', payload: { clef: 'bass' } } },
  'instrument.set': { summary: 'Rename a part or give it a transposition (semitones).', call: { type: 'instrument.set', payload: { name: 'Alto Sax', transposition: 9 } } },
  'page.set': { summary: 'Page margins, staff size and system gap in millimetres (null clears).', call: { type: 'page.set', payload: { marginLeft: 15, staffSize: 6.5 } } },
};
