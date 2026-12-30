import { BINDINGS } from './keymap.js';
import type { ChartAction } from './keymap.js';

/**
 * The command palette's registry (SIB2-308): one list of everything the app can be asked to do, searchable by name.
 *
 * Three kinds of thing are in it. **Actions** are the keymap's own (`./keymap.ts`), run exactly as their key would be.
 * **Panels** and **selection** commands take a person to the control that does an op: most ops need a value (a pitch, a
 * key, a name), so the palette opens the rail panel or the Selected inspector that holds the control and focuses it,
 * instead of guessing the value. **Routes** go to another view. Each command names the ops it reaches in `ops`, which is
 * also searchable (`note.set`), and `tests/unit/ui-commands.test.ts` fails when an op in `OPERATION_TYPES` is reached by
 * none (Q79: every capability has a control, and now a way to find it).
 */

export type CommandTarget =
  | { kind: 'action'; action: ChartAction }
  /** Open the rail panel with this title (`RailPanel`) and focus it. */
  | { kind: 'panel'; panel: string }
  /** Show the Selected inspector, which holds the controls of whatever is selected; `hint` says what to select first. */
  | { kind: 'selection'; hint: string }
  | { kind: 'route'; hash: string };

export interface Command {
  id: string;
  title: string;
  group: string;
  /** Extra words that find it. */
  keywords: string;
  /** The op types whose control this command takes a person to. */
  ops: readonly string[];
  target: CommandTarget;
}

const NOTE = 'Pick a note or rest first (click it on the sheet)';
const BAR = 'Pick a bar first (click it on the sheet)';
const CHORD = 'Pick a chord symbol first, or click above a bar to add one';

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function selection(title: string, ops: string[], hint: string, keywords = ''): Command {
  return { id: `selection:${slug(title)}`, title, group: 'Selection', keywords, ops, target: { kind: 'selection', hint } };
}

function panel(title: string, panelTitle: string, ops: string[] = [], keywords = ''): Command {
  return { id: `panel:${slug(title)}`, title, group: 'Rail', keywords: `${panelTitle} ${keywords}`, ops, target: { kind: 'panel', panel: panelTitle } };
}

/** Every rail panel of the score view, by the title its `RailPanel` carries (a test holds the two lists together). */
export const RAIL_PANELS: readonly string[] = [
  'Transpose',
  'Staves and voices',
  'Title block',
  'Bars per line',
  'Layout',
  'Page setup',
  'Clef and key',
  'Footer',
  'Tempo',
  'Chord symbols',
  'Face',
  'Paper',
  'Page numbers',
  'Blank staves',
  'Bar numbers',
  'Transposing parts',
  'Part',
  'Mixer',
  'Settings',
  'Export',
];

const ACTIONS: Command[] = BINDINGS.filter((binding) => binding.action !== 'palette').map((binding) => ({
  id: `action:${binding.action}`,
  title: binding.label,
  group: 'Keyboard',
  keywords: binding.does,
  ops: binding.action === 'undo' ? ['undo'] : binding.action === 'redo' ? ['redo'] : [],
  target: { kind: 'action', action: binding.action },
}));

const OPS: Command[] = [
  // The selected note or rest
  selection('Edit the selected note: pitch, duration, accidental, tie', ['note.set'], NOTE, 'change pitch length value dot spelling'),
  selection('Add a note', ['note.add'], NOTE, 'enter insert type'),
  selection('Delete a note', ['note.rm'], NOTE, 'remove'),
  selection('Move a note to another staff or hand', ['note.move', 'hand.move'], NOTE, 'hand split piano re-home'),
  selection('Add or remove a rest', ['rest.add', 'rest.rm'], NOTE, 'silence'),
  selection('Clear or paste a range of bars', ['range.clear', 'range.paste'], NOTE, 'copy cut paste duplicate'),
  selection('Add a grace note', ['grace.add', 'grace.rm'], NOTE, 'acciaccatura appoggiatura'),
  selection('Add a lyric', ['lyric.set', 'lyric.rm', 'lyrics.set'], NOTE, 'words syllable verse text sing'),
  selection('Set a dynamic (p, f, mf…)', ['dynamic.set', 'dynamic.rm'], NOTE, 'piano forte volume loud soft'),
  selection('Add a crescendo or diminuendo hairpin', ['hairpin.set', 'hairpin.rm'], NOTE, 'wedge cresc dim'),
  selection('Add a slur or tie across notes', ['slur.set', 'slur.rm'], NOTE, 'legato phrase'),
  selection('Add an 8va or 15ma line', ['ottava.set', 'ottava.rm'], NOTE, 'octave shift'),
  selection('Make a tuplet (triplet)', ['tuplet.set', 'tuplet.rm'], NOTE, 'triplet quintuplet'),
  selection('Add a fermata', ['fermata.set', 'fermata.rm'], NOTE, 'hold pause'),
  selection('Add an articulation: staccato, accent, fall, doit, scoop, plop', ['note.set'], NOTE, 'marcato jazz'),
  // The selected bar
  selection('Set a section or rehearsal letter', ['section.set', 'section.rm'], BAR, 'A B C name form'),
  selection('Set a barline or repeat', ['barline.set'], BAR, 'double final repeat start end'),
  selection('Add a 1st or 2nd ending', ['ending.set', 'ending.rm'], BAR, 'volta'),
  selection('Break the line before this bar', ['break.set', 'break.rm'], BAR, 'system page newline'),
  selection('Add a navigation mark: segno, coda, D.C., D.S., Fine', ['nav.set', 'nav.rm'], BAR, 'repeat jump'),
  selection('Add or remove a bar', ['bar.add', 'bar.rm'], BAR, 'measure insert delete'),
  selection('Add text above a bar', ['text.set', 'text.rm'], BAR, 'annotation direction words expression'),
  // Chord symbols
  selection('Nudge a chord symbol', ['nudge.set'], CHORD, 'move offset position shift adjust collision overlap'),
  selection('Edit a chord symbol', ['chord.set', 'chord.rm'], CHORD, 'harmony changes Cmaj7 Dm7 change fix'),
  // The rail
  panel('Transpose the chart', 'Transpose', ['transpose'], 'key up down semitone'),
  panel('Add or remove a part, staff or voice', 'Staves and voices', ['part.add', 'part.rm', 'staff.add', 'staff.rm', 'voice.add', 'voice.rm'], 'instrument grand staff'),
  panel('Change an instrument', 'Staves and voices', ['instrument.set'], 'patch sound'),
  panel('Change a clef', 'Clef and key', ['clef.set'], 'treble bass alto tenor'),
  panel('Edit the title, composer and style', 'Title block', ['meta.set'], 'name author'),
  panel('Change the key signature or time signature', 'Clef and key', ['meta.set'], 'meter'),
  panel('Change the tempo', 'Tempo', ['meta.set'], 'bpm speed'),
  panel('Change the footer', 'Footer', ['meta.set'], ''),
  panel('Change how chord symbols are written', 'Chord symbols', ['meta.set'], 'jazz delta maj7 style'),
  panel('Set bars per line', 'Bars per line', ['meta.set'], 'four bar grid'),
  panel('Set the layout', 'Layout', ['meta.set'], 'lead sheet score systems'),
  panel('Set page margins, staff size and system gap', 'Page setup', ['page.set'], 'paper spacing'),
  panel('Number the bars', 'Bar numbers', ['meta.set'], 'measure'),
  panel('Number the pages', 'Page numbers', ['meta.set'], ''),
  panel('Add blank staves', 'Blank staves', ['meta.set'], 'manuscript'),
  panel('Choose the music face', 'Face', [], 'font bravura petaluma handwritten'),
  panel('Choose the paper size', 'Paper', [], 'a4 letter'),
  panel('Preview a transposing instrument part', 'Part', [], 'concert written Bb Eb'),
  panel('Save a part view', 'Part', ['partview.set', 'partview.rm'], 'saved part view name bars per line layout export instrument'),
  panel('Transposing parts', 'Transposing parts', [], 'concert pitch written'),
  panel('Mute, solo or change the sound of a part', 'Mixer', [], 'playback volume sound instrument listen balance'),
  panel('Open settings', 'Settings', [], 'setup page chart options preferences'),
  panel('Export as PDF or MusicXML', 'Export', [], 'print download save musicxml midi'),
];

const ROUTES: Command[] = [
  { id: 'route:library', title: 'Open the library', group: 'Go to', keywords: 'charts home list', ops: [], target: { kind: 'route', hash: '#/' } },
  { id: 'route:new', title: 'Create a new chart', group: 'Go to', keywords: 'new score blank', ops: ['score.create'], target: { kind: 'route', hash: '#/' } },
  { id: 'route:import', title: 'Import a score from a photo, MusicXML or NoteEvents', group: 'Go to', keywords: 'upload scan omr', ops: [], target: { kind: 'route', hash: '#/' } },
  { id: 'route:audio', title: 'Open audio transcription', group: 'Go to', keywords: 'recording transcribe', ops: [], target: { kind: 'route', hash: '#/audio' } },
  { id: 'route:tokens', title: 'Open API tokens', group: 'Go to', keywords: 'cli access', ops: [], target: { kind: 'route', hash: '#/tokens' } },
  { id: 'route:account', title: 'Open the account page', group: 'Go to', keywords: 'delete sign out', ops: [], target: { kind: 'route', hash: '#/account' } },
];

export const COMMANDS: readonly Command[] = [...ACTIONS, ...OPS, ...ROUTES];

/** Whether a command needs a chart open. */
export const needsChart = (command: Command): boolean => command.target.kind !== 'route';

/**
 * Commands matching `query`: every space-separated word must appear in the title, group, keywords or ops. Title
 * matches rank first, and a title that starts with the word ahead of one that merely contains it; ties keep registry order.
 */
export function searchCommands(commands: readonly Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) return [...commands];
  const scored: { command: Command; score: number; order: number }[] = [];
  commands.forEach((command, order) => {
    const title = command.title.toLowerCase();
    const rest = `${command.group} ${command.keywords} ${command.ops.join(' ')}`.toLowerCase();
    let score = 0;
    for (const word of words) {
      if (title.startsWith(word)) score += 3;
      else if (title.includes(` ${word}`)) score += 2;
      else if (title.includes(word)) score += 1;
      else if (rest.includes(word)) score += 0;
      else return;
    }
    scored.push({ command, score, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((entry) => entry.command);
}
