import { OperationError } from './errors.js';
import type { Operation, OperationType } from './operations.js';

/**
 * The payload fields each operation knows (SIB2-188).
 *
 * A field the applier does not read used to be accepted and dropped without a word — a `tuplet` on
 * `note.add` "worked" and did nothing, so a caller could not tell its input had no effect. A *new*
 * write that names one is now refused as a validation failure that names the field.
 *
 * **Only new writes are checked** (`createApplier.apply`), never replay: ADR-0028 says an old
 * operation shape stays readable forever because undo replays the log, and a log written before this
 * check may hold an op with a field we now call unknown. `replay` and `resolveLog` do not call this,
 * so every stored log still replays exactly. Recorded fields (`id`, `bars`) are in the lists because
 * the applier writes them back into the payload and a client may echo them.
 *
 * Adding a payload field means adding it here too, or a new write that uses it is refused.
 */
const KNOWN_FIELDS: Record<OperationType, readonly string[]> = {
  'score.create': ['id', 'title', 'composer', 'style', 'key', 'time', 'barCount', 'pickup', 'bars', 'instruments', 'parts'],
  'score.import': ['document'],
  'meta.set': ['title', 'subtitle', 'composer', 'arranger', 'style', 'key', 'time', 'footer', 'footerPages', 'signaturePolicy', 'chordStyle', 'barsPerSystem', 'tempo', 'layout', 'showInstrumentNames', 'chordDiagrams'],
  'note.add': ['pitch', 'drum', 'head', 'duration', 'accidental', 'tie', 'spellingPinned', 'articulations', 'id'],
  'note.set': ['pitch', 'drum', 'head', 'duration', 'accidental', 'tie', 'spellingPinned', 'articulations'],
  'note.rm': [],
  'note.move': ['to', 'ids'],
  'hand.move': ['from', 'to', 'first', 'last', 'below', 'above', 'ids'],
  'range.paste': ['clip', 'ids'],
  'range.clear': ['staff', 'first', 'last', 'harmony'],
  'rest.add': ['duration', 'id'],
  'rest.rm': [],
  'chord.set': ['text', 'spellingPinned', 'id'],
  'chord.rm': [],
  'text.set': ['text', 'until', 'id'],
  'text.rm': [],
  'nudge.set': ['object', 'dx', 'dy'],
  transpose: ['to'],
  'section.set': ['letter', 'name', 'id'],
  'section.rm': [],
  'barline.set': ['start', 'end'],
  'ending.set': ['numbers', 'role'],
  'ending.rm': [],
  'partview.set': ['name', 'instrument', 'barsPerSystem'],
  'partview.rm': ['name'],
  'tuplet.set': ['actual', 'normal', 'count', 'id'],
  'tuplet.rm': [],
  'break.set': ['kind'],
  'break.rm': [],
  'nav.set': ['kind'],
  'nav.rm': ['kind'],
  'fermata.set': [],
  'fermata.rm': [],
  'slur.set': ['to', 'placement', 'id'],
  'slur.rm': [],
  'ottava.set': ['to', 'shift', 'id'],
  'ottava.rm': [],
  'lyric.set': ['text', 'verse', 'syllabic', 'extend'],
  'lyric.rm': ['verse'],
  'lyrics.set': ['staff', 'voice', 'first', 'last', 'text', 'verse'],
  'dynamic.set': ['value'],
  'dynamic.rm': [],
  'hairpin.set': ['to', 'shape', 'id'],
  'hairpin.rm': [],
  'grace.add': ['pitch', 'value', 'slashed', 'accidental', 'id'],
  'grace.rm': [],
  'bar.add': ['count', 'ids'],
  'bar.rm': [],
  'part.add': ['name', 'shortName', 'instrument', 'transposition', 'staffType', 'clef', 'id', 'staffId'],
  'part.rm': ['force'],
  'staff.add': ['type', 'clef', 'id'],
  'staff.rm': ['force'],
  'voice.add': ['index'],
  'voice.rm': ['force'],
  'clef.set': ['clef'],
  'page.set': ['marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'staffSize', 'systemGap'],
  'instrument.set': ['name', 'shortName', 'instrument', 'transposition'],
};

/** Throws a validation failure naming the first payload field the operation does not know. */
export function rejectUnknownFields(operation: Operation, index?: number): void {
  const known = KNOWN_FIELDS[operation.type];
  // An unknown type is the applier's own refusal; do not pre-empt its message.
  if (known === undefined) return;
  const payload = (operation as { payload?: unknown }).payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return;
  for (const field of Object.keys(payload)) {
    if (!known.includes(field)) {
      throw new OperationError(
        {
          kind: 'validation',
          detail: `${operation.type} has no field ${JSON.stringify(field)}; it takes ${
            known.length === 0 ? 'no fields' : known.join(', ')
          }`,
        },
        index,
      );
    }
  }
}
