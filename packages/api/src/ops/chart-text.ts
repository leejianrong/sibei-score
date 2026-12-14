import type { KeySignature, NoteValue } from '@sibei/model';
import { OperationError } from './errors.js';
import type { Operation } from './operations.js';

/**
 * A whole lead sheet as plain text, parsed into one create batch (SIB2-294). An LLM writes this in a single
 * call instead of a `score.create` plus a `chord.set` per chord:
 *
 *     title: Blue Bossa
 *     composer: Kenny Dorham
 *     key: Cm
 *     time: 4/4
 *
 *     [A Head]
 *     |: Cm7 | Cm7 | Fm7 | Fm7 |
 *     | Dm7b5 G7 | Cm7 | Cm7 G7@4 :|
 *     [B]
 *     | % | % | Dm7b5 | G7 |]
 *
 * `//` starts a comment. Header lines are `title`, `composer`, `key` (`Db`, `F#m`), `time` and `id`. `[A]` or `[A Name]` starts a
 * section at the next bar. A bar is what sits between `|`s: chords separated by spaces, spread evenly over the
 * bar unless one carries `@beat` (`G7@4`, `Am7@2.5`); `%` repeats the previous bar's chords; nothing at all is an
 * empty bar. `|:` and `:|` are repeat signs, `||` a double bar and `|]` the final barline. Chord symbols are
 * judged by the same applier as `chord set`, so this parser never decides what a legal chord is.
 *
 * It only *produces operations*: the write goes through the applier like any other batch (ADR-0003), so a
 * chart that fails (an unknown chord) lands nothing, and an undo takes the whole chart back.
 */
export function parseChartText(text: string, fallbackId: string): Operation[] {
  const header: Record<string, string> = {};
  const bars: BarSpec[] = [];
  const sections: { bar: number; letter: string | null; name: string | null }[] = [];
  let pendingSection: { letter: string | null; name: string | null } | null = null;

  const fail = (line: number, message: string): never => {
    throw new OperationError({ kind: 'validation', detail: `chart text, line ${line}: ${message}` });
  };

  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (line === '') return;

    const head = /^(title|composer|key|time|id)\s*:\s*(.*)$/i.exec(line);
    if (head !== null && bars.length === 0 && !line.includes('|')) {
      header[head[1]!.toLowerCase()] = head[2]!.trim();
      return;
    }

    const section = /^\[([^\]]*)\]$/.exec(line);
    if (section !== null) {
      const words = section[1]!.trim().split(/\s+/).filter((word) => word !== '');
      if (words.length === 0) return fail(lineNo, 'a section needs a letter or a name, like [A] or [A Head]');
      const letter = /^[A-Z]$/.test(words[0]!) ? words[0]! : null;
      const name = (letter === null ? words : words.slice(1)).join(' ');
      pendingSection = { letter, name: name === '' ? null : name };
      return;
    }

    if (!line.includes('|')) return fail(lineNo, `expected a header like "key: Cm", a section like "[A]", or bars between | marks; got ${JSON.stringify(line)}`);

    // `split` with a capture alternates content and barline: c0 b0 c1 b1 ... cn. A normal row opens and closes
    // on a barline, so c0 and cn are empty; the contents between are the bars, an empty one being an empty bar.
    const pieces = line.split(/(\|:|:\||\|\||\|\]|\|)/).map((piece) => piece.trim());
    for (let at = 0; at < pieces.length; at += 2) {
      const content = pieces[at] ?? '';
      if (content === '' && (at === 0 || at === pieces.length - 1)) continue;
      const before = pieces[at - 1];
      const after = pieces[at + 1];
      const spec: BarSpec = {
        line: lineNo,
        tokens: content === '' ? [] : content.split(/\s+/),
        start: before === '|:',
        end: after === ':|' ? 'repeat-end' : after === '||' ? 'double' : after === '|]' ? 'final' : undefined,
      };
      if (pendingSection !== null) {
        sections.push({ bar: bars.length + 1, ...pendingSection });
        pendingSection = null;
      }
      bars.push(spec);
    }
  });

  if (bars.length === 0) throw new OperationError({ kind: 'validation', detail: 'chart text has no bars: write bars between | marks, like "| Cm7 | Fm7 |"' });

  const time = header.time === undefined ? { beats: 4, beatValue: 4 as NoteValue } : timeOf(header.time);
  const operations: Operation[] = [
    {
      type: 'score.create',
      payload: {
        id: header.id ?? fallbackId,
        ...(header.title === undefined ? {} : { title: header.title }),
        ...(header.composer === undefined ? {} : { composer: header.composer }),
        ...(header.key === undefined ? {} : { key: keyOf(header.key) }),
        time,
        barCount: bars.length,
      },
    },
  ];

  let previous: string[] = [];
  bars.forEach((bar, at) => {
    const number = at + 1;
    let chords = bar.tokens;
    if (chords.length === 1 && chords[0] === '%') {
      if (at === 0) fail(bar.line, '% repeats the previous bar, and this is the first');
      chords = previous;
    }
    previous = chords;
    operations.push(...chordOperations(number, chords, time.beats, (message) => fail(bar.line, message)));
    if (bar.start || bar.end !== undefined) {
      operations.push({
        type: 'barline.set',
        target: `bar${number}`,
        payload: { ...(bar.start ? { start: 'repeat-start' as const } : {}), ...(bar.end === undefined ? {} : { end: bar.end }) },
      });
    }
  });
  for (const section of sections) {
    operations.push({
      type: 'section.set',
      target: `bar${section.bar}`,
      payload: { ...(section.letter === null ? {} : { letter: section.letter }), ...(section.name === null ? {} : { name: section.name }) },
    });
  }
  return operations;
}

interface BarSpec {
  line: number;
  tokens: string[];
  start: boolean;
  end: 'repeat-end' | 'double' | 'final' | undefined;
}

function keyOf(spec: string): KeySignature {
  const match = /^([A-G])(bb|b|#|##)?(m)?$/.exec(spec.trim());
  if (match === null) throw new OperationError({ kind: 'validation', detail: `chart text: ${JSON.stringify(spec)} is not a key; write Db, F#m or C` });
  const alters: Record<string, number> = { bb: -2, b: -1, '': 0, '#': 1, '##': 2 };
  return {
    tonic: match[1] as KeySignature['tonic'],
    alter: (alters[match[2] ?? ''] ?? 0) as KeySignature['alter'],
    mode: match[3] === undefined ? 'major' : 'minor',
  };
}

function timeOf(spec: string): { beats: number; beatValue: NoteValue } {
  const match = /^(\d+)\/(\d+)$/.exec(spec.trim());
  if (match === null) throw new OperationError({ kind: 'validation', detail: `chart text: ${JSON.stringify(spec)} is not a time signature; write 4/4` });
  return { beats: Number(match[1]), beatValue: Number(match[2]) as NoteValue };
}

/**
 * One bar's chord tokens as `chord.set` operations: spread evenly over the bar unless a token carries `@beat`.
 * Shared by the chart text and `sbscore chord fill` (SIB2-296), so the two cannot disagree about placement.
 */
export function chordOperations(
  bar: number,
  tokens: readonly string[],
  beats: number,
  fail: (message: string) => never,
): Operation[] {
  return tokens.map((token, index) => {
    const split = /^(.+?)@(\d+(?:\.\d+)?)$/.exec(token);
    const symbol = split === null ? token : split[1]!;
    const beat = split === null ? 1 + (index * beats) / tokens.length : Number(split[2]);
    if (!Number.isInteger(beat * 2) || beat < 1 || beat >= beats + 1) {
      return fail(
        `chord ${JSON.stringify(symbol)} would land on beat ${beat}, which is not on a beat or half beat of a ${beats}-beat bar; give it a beat, like ${symbol}@${Math.min(beats, Math.max(1, Math.round(beat)))}`,
      );
    }
    return { type: 'chord.set', target: `bar${bar}.beat${beat}`, payload: { text: symbol } } as Operation;
  });
}

/**
 * `chord fill`: a pattern of bars (`Cm7 | Fm7 | Dm7b5 G7`) cycled over bars `first`..`last`, as chord operations.
 */
export function fillChordOperations(first: number, last: number, pattern: string, beats: number): Operation[] {
  const fail = (message: string): never => {
    throw new OperationError({ kind: 'validation', detail: `chord fill: ${message}` });
  };
  const cells = pattern.split('|').map((cell) => cell.trim().split(/\s+/).filter((token) => token !== ''));
  if (cells.length === 0 || cells.every((cell) => cell.length === 0)) fail('the pattern is empty; write bars separated by |, like "Cm7 | Fm7 | Dm7b5 G7"');
  if (!(first >= 1) || last < first) fail(`the bars ${first}-${last} are not a range`);
  const operations: Operation[] = [];
  for (let bar = first; bar <= last; bar += 1) {
    const cell = cells[(bar - first) % cells.length]!;
    operations.push(...chordOperations(bar, cell, beats, fail));
  }
  return operations;
}
