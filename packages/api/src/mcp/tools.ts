import { TICKS_PER_QUARTER, invalidBars, lintScore, projectScore, reviewSummary } from '@sibei/model';
import type { Score } from '@sibei/model';
import { EXPORT_FONTS, EXPORT_FORMATS, EXPORT_INSTRUMENTS, EXPORT_PAPERS } from '../export/export.js';
import { parseChartText } from '../ops/chart-text.js';
import { OperationError } from '../ops/errors.js';
import { OPERATION_TYPES } from '../ops/operations.js';

/**
 * The MCP tools (V22a/V22b, ADR-0034 decision 5), defined **once** and run over two backends: the server's
 * own (`mcp/backend.ts`, straight onto the applier, reader and exporter, for `/mcp`) and the CLI's HTTP
 * client (`sbscore mcp`, over stdio). Because both reach this file, "the same tool results as `/mcp`" is a
 * property of the code and not a promise: the arguments, the shaping of a result and the shape of a failure
 * cannot drift between the two.
 *
 * **A tool result is the API's own structured response or error** (ADR-0008), not a rewrite of it. A
 * success carries the JSON the matching `/v1/` route answers; a failure carries `{ error: { kind, message,
 * detail?, currentVersion?, operation? } }` verbatim, so an agent branches on `kind` and re-reads at
 * `currentVersion` after a stale write exactly as a CLI caller would. The one thing a tool adds is a
 * readable form: `read_score` answers the text projection (ADR-0009), which prints the addresses a write
 * accepts, so reading teaches the agent how to write.
 *
 * Nothing here writes. A tool reaches a score only through the {@link McpBackend} it is given, and the
 * server's backend is a thin wrapper over the applier, the only writer (ADR-0003).
 */

/** A failure as the API reports it. The `/v1/` problem body's `error` object, field for field. */
export class McpToolError extends Error {
  readonly kind: string;
  readonly detail: unknown;
  readonly currentVersion: number | undefined;
  readonly operation: number | undefined;

  constructor(kind: string, message: string, extra: { detail?: unknown; currentVersion?: number; operation?: number } = {}) {
    super(message);
    this.name = 'McpToolError';
    this.kind = kind;
    this.detail = extra.detail;
    this.currentVersion = extra.currentVersion;
    this.operation = extra.operation;
  }
}

export interface ExportedArtefact {
  bytes: Uint8Array;
  contentType: string;
  filename: string;
}

export interface ExportChoices {
  format?: string;
  instrument?: string;
  paper?: string;
  font?: string;
}

/**
 * What a tool needs from a library, whoever hosts it. Every method throws {@link McpToolError} for a failure
 * the API would report, and returns the API's own JSON for a success. `unknown` for the wire shapes, on
 * purpose: both hosts hand back what their transport already decoded, and a tool only forwards it.
 */
export interface McpBackend {
  list(): Promise<unknown>;
  read(id: string): Promise<{ score: Score; version: number; updatedAt: string }>;
  /** Apply a create batch (its first operation is `score.create`). */
  create(operations: readonly unknown[]): Promise<unknown>;
  /** `dryRun` checks the batch and answers what would change without writing (SIB2-293). */
  apply(id: string, operations: readonly unknown[], expectedVersion: number, options?: { dryRun?: boolean }): Promise<unknown>;
  undo(id: string, expectedVersion: number): Promise<unknown>;
  redo(id: string, expectedVersion: number): Promise<unknown>;
  exportScore(id: string, choices: ExportChoices): Promise<ExportedArtefact>;
}

export type ToolAccess = 'read' | 'write';

export interface McpContent {
  type: 'text' | 'resource';
  text?: string;
  resource?: { uri: string; mimeType: string; blob?: string; text?: string };
}

export interface ToolResult {
  content: McpContent[];
  structuredContent?: unknown;
  isError?: boolean;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** What a caller needs to be allowed to do to run it. */
  access: ToolAccess;
  run(backend: McpBackend, args: Record<string, unknown>): Promise<ToolResult>;
}

/** An argument the tool cannot run without. The API's own `validation` kind, so it is branchable like the rest. */
function invalid(message: string): McpToolError {
  return new McpToolError('validation', message);
}

function text(args: Record<string, unknown>, key: string, required: boolean): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) {
    if (required) throw invalid(`\`${key}\` is required`);
    return undefined;
  }
  if (typeof value !== 'string' || (required && value === '')) throw invalid(`\`${key}\` must be a${required ? ' non-empty' : ''} string`);
  return value;
}

function whole(args: Record<string, unknown>, key: string): number {
  const value = args[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw invalid(`\`${key}\` is required: the score version you last read (every write carries one, ADR-0003)`);
  }
  return value;
}

function operations(args: Record<string, unknown>): unknown[] {
  const value = args.operations;
  if (!Array.isArray(value) || value.length === 0) throw invalid('`operations` must be a non-empty list');
  return value;
}

function json(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }], structuredContent: value };
}

const OPERATIONS_SCHEMA = {
  type: 'array',
  minItems: 1,
  description:
    'The operations to apply, in order, as one all-or-nothing batch (one undo undoes the batch). ' +
    'Each is `{ type, target?, payload? }`. `target` is an address printed by read_score: `bar3.beat2` a beat ' +
    '(where note.add and chord.set land; a beat with nothing on it is refused, listing the real onsets), `bar3.n2` ' +
    'the second item of bar 3, `note-17` a stable id, and a bare `bar3` for the whole-bar operations (section, barline, ending). A score with several staves or voices ' +
    'needs `s2.bar3.n2` (staff 2) or `s2.v2.bar3.n2` (staff 2, voice 2); a bare address is then refused with the candidates ' +
    'listed. Structure: part.add, part.rm (`p2`), staff.add, staff.rm (`s2`), voice.add, voice.rm (`s2.v2`), clef.set (`s2`, `s2.bar5`), instrument.set (name, shortName, instrument, transposition). Page: page.set (marginTop/Right/Bottom/Left, staffSize, systemGap in mm; null clears). Between hands: note.move (target `bar3.n2` or a pitch `bar3.n2.E4`, payload `{to: "s2"}`) and hand.move (payload `{from, to, first, last, below?, above?}`). Ranges: range.paste (target `bar9.beat1`, payload `{clip}` where the clip is the JSON `sbscore range copy` prints: it replaces the span it covers) and range.clear (payload `{staff: "s1", first, last, harmony?}`). Marks: dynamic.set (target a note or rest, payload `{value: "mf"}`, one of ppp pp p mp mf f ff fff sf sfz fp rfz) and dynamic.rm; hairpin.set (target the start note, payload `{to, shape: "crescendo"|"diminuendo"}`) and hairpin.rm; lyric.set (target a note, payload `{text, verse?, syllabic?, extend?}`), lyric.rm, and lyrics.set (no target; payload `{staff?, voice?, first, last, text, verse?}` distributes "words by spaces, syl-la-bles by hyphens, _ for a held note" over a bar range).',
  items: {
    type: 'object',
    required: ['type'],
    properties: {
      type: { type: 'string', enum: [...OPERATION_TYPES] },
      target: { type: 'string', description: 'An address from read_score, e.g. bar3, bar3.n2, bar3.beat3.' },
      payload: {
        type: 'object',
        description:
          'The operation\'s fields, e.g. { "text": "Cmaj7" } for chord.set, ' +
          '{ "pitch": "Eb5", "duration": { "value": 4, "dots": 0 } } for note.add (value 1, 2, 4, 8, 16 or 32).',
      },
    },
  },
} as const;

const ID = { type: 'string', description: 'The score id, as list_scores prints it.' } as const;
const EXPECTED = {
  type: 'integer',
  minimum: 0,
  description:
    'The score version you last read. A write on a stale version is refused with kind "stale-version" and ' +
    '`currentVersion`: re-read, then retry at that version.',
} as const;

export const MCP_TOOLS: readonly McpTool[] = [
  {
    name: 'list_scores',
    description: 'List your charts: id, version, key, title and composer of each.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    access: 'read',
    async run(backend) {
      return json(await backend.list());
    },
  },
  {
    name: 'read_score',
    description:
      'Read a chart. The default `projection` is a compact text view (bars four to a row, chords above the notes, ' +
      'review flags) that prints the addresses write tools accept, and the version to pass back as expectedVersion. ' +
      'Use format "json" for the full structured document when the projection leaves something out.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: ID,
        format: { type: 'string', enum: ['projection', 'json'], default: 'projection' },
        bars: {
          type: 'string',
          description: 'Only these bars of the projection, e.g. "5-8" or "9". Addresses stay the real ones. Saves context on a long chart.',
        },
      },
      additionalProperties: false,
    },
    access: 'read',
    async run(backend, args) {
      const record = await backend.read(text(args, 'id', true)!);
      const format = text(args, 'format', false) ?? 'projection';
      if (format === 'json') return json(record);
      if (format !== 'projection') throw invalid('`format` must be "projection" or "json"');
      const bars = text(args, 'bars', false);
      const found = bars === undefined ? null : /^(\d+)(?:-(\d+))?$/.exec(bars);
      if (bars !== undefined && (found === null || Number(found[2] ?? found[1]) < Number(found[1]))) {
        throw invalid('`bars` must be a bar or a range like "5-8"');
      }
      const projection = projectScore(
        record.score,
        found === null ? {} : { bars: { first: Number(found[1]), last: Number(found[2] ?? found[1]) } },
      );
      return {
        content: [{ type: 'text', text: `${projection}\n\nversion: ${record.version}` }],
        structuredContent: { version: record.version, updatedAt: record.updatedAt, projection },
      };
    },
  },
  {
    name: 'lint_score',
    description:
      'Check a chart for authoring problems: a bar with no chord in a chart that has them, a repeat that never ' +
      'closes, a missing final barline. Each finding has the `address` to fix. Advice only; nothing is changed. ' +
      '(Review flags such as an unparsed chord or a bar that does not fill the meter are in `read_score`\'s `!`.)',
    inputSchema: { type: 'object', required: ['id'], properties: { id: ID }, additionalProperties: false },
    access: 'read',
    async run(backend, args) {
      const record = await backend.read(text(args, 'id', true)!);
      return json({ version: record.version, findings: lintScore(record.score) });
    },
  },
  {
    name: 'check_bars',
    description:
      'List only the bars that do not fill the meter: each with its number, whether it is `under` or `over`, and by how ' +
      'many quarter-note beats. Cheap to call after an edit, instead of reading the whole chart. Empty bars and a pickup ' +
      'are not listed. `ok` is false when anything at all is flagged for review (an unparsed chord counts), so read the ' +
      'chart then. Nothing is changed.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: ID }, additionalProperties: false },
    access: 'read',
    async run(backend, args) {
      const record = await backend.read(text(args, 'id', true)!);
      const review = reviewSummary(record.score);
      return json({
        version: record.version,
        ok: !review.anythingFlagged,
        meterNote: review.meterNote,
        invalidBars: invalidBars(record.score).map((bar) => ({
          bar: bar.barNumber,
          status: bar.status,
          beats: Math.abs(bar.actual - bar.expected) / TICKS_PER_QUARTER,
        })),
      });
    },
  },
  {
    name: 'create_score',
    description:
      'Create a chart. `operations` is a batch whose first operation is `score.create`, e.g. ' +
      '{ "type": "score.create", "payload": { "id": "autumn-leaves", "title": "Autumn Leaves", "barCount": 32 } }, ' +
      'optionally followed by more operations. For a lead sheet, pass `chartText` instead: header lines then bars, ' +
      'e.g. "title: Blue Bossa\\nkey: Cm\\n[A]\\n|: Cm7 | Fm7 | Dm7b5 G7 | Cm7 :|" (chords spread evenly over a bar, ' +
      '`G7@4` pins a beat, `%` repeats the bar, `[A Name]` starts a section, `|:` `:|` `||` `|]` are barlines). ' +
      'Answers the new id and its version.',
    inputSchema: {
      type: 'object',
      properties: {
        operations: OPERATIONS_SCHEMA,
        chartText: { type: 'string', description: 'A whole lead sheet as text, instead of `operations`. Give `id` to name it.' },
        id: { type: 'string', description: 'The new chart\'s id when using chartText (default: from the title).' },
      },
      additionalProperties: false,
    },
    access: 'write',
    async run(backend, args) {
      const chartText = text(args, 'chartText', false);
      if (chartText === undefined) return json(await backend.create(operations(args)));
      const id = text(args, 'id', false) ?? 'chart';
      try {
        return json(await backend.create(parseChartText(chartText, id)));
      } catch (error) {
        if (error instanceof OperationError) throw new McpToolError('validation', error.message);
        throw error;
      }
    },
  },
  {
    name: 'edit_score',
    description:
      'Edit a chart with a batch of operations, atomically, at the version you read. Answers the new version and ' +
      'what changed. A failure names the operation (`operation`, 1-based) and why, with the real data to correct it ' +
      '(an address miss lists the bar\'s actual onsets).',
    inputSchema: {
      type: 'object',
      required: ['id', 'expectedVersion', 'operations'],
      properties: {
        id: ID,
        expectedVersion: EXPECTED,
        operations: OPERATIONS_SCHEMA,
        dryRun: {
          type: 'boolean',
          default: false,
          description:
            'When true, check the batch and answer what it would change (`changed`, `applied`, and `invalidBars`: ' +
            'bars that would not fill the meter) without writing anything. Use it to test an uncertain batch.',
        },
      },
      additionalProperties: false,
    },
    access: 'write',
    async run(backend, args) {
      const dryRun = args.dryRun === true;
      return json(
        await backend.apply(text(args, 'id', true)!, operations(args), whole(args, 'expectedVersion'), dryRun ? { dryRun } : undefined),
      );
    },
  },
  {
    name: 'undo',
    description: 'Undo the last batch on a chart. Idempotent at the start of history (`moved: false`).',
    inputSchema: { type: 'object', required: ['id', 'expectedVersion'], properties: { id: ID, expectedVersion: EXPECTED }, additionalProperties: false },
    access: 'write',
    async run(backend, args) {
      return json(await backend.undo(text(args, 'id', true)!, whole(args, 'expectedVersion')));
    },
  },
  {
    name: 'redo',
    description: 'Redo the last undone batch on a chart. Idempotent past the end of history (`moved: false`).',
    inputSchema: { type: 'object', required: ['id', 'expectedVersion'], properties: { id: ID, expectedVersion: EXPECTED }, additionalProperties: false },
    access: 'write',
    async run(backend, args) {
      return json(await backend.redo(text(args, 'id', true)!, whole(args, 'expectedVersion')));
    },
  },
  {
    name: 'export_score',
    description:
      'Export a chart as a printable PDF (the engraved lead sheet) or as MusicXML. `instrument` renders a transposing ' +
      'part instead of the concert score. A PDF comes back as an embedded resource.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: ID,
        format: { type: 'string', enum: EXPORT_FORMATS.filter((format) => format !== 'svg'), default: 'pdf' },
        instrument: { type: 'string', enum: [...EXPORT_INSTRUMENTS], default: 'concert' },
        paper: { type: 'string', enum: [...EXPORT_PAPERS] },
        font: { type: 'string', enum: [...EXPORT_FONTS] },
      },
      additionalProperties: false,
    },
    access: 'read',
    async run(backend, args) {
      const id = text(args, 'id', true)!;
      const choices: ExportChoices = {};
      for (const key of ['format', 'instrument', 'paper', 'font'] as const) {
        const value = text(args, key, false);
        if (value !== undefined) choices[key] = value;
      }
      const artefact = await backend.exportScore(id, choices);
      const summary = { filename: artefact.filename, contentType: artefact.contentType, bytes: artefact.bytes.length };
      const uri = `sibei://scores/${encodeURIComponent(id)}/${encodeURIComponent(artefact.filename)}`;
      const body = Buffer.from(artefact.bytes);
      const isText = artefact.contentType.includes('xml');
      return {
        content: [
          { type: 'text', text: JSON.stringify(summary) },
          {
            type: 'resource',
            resource: isText
              ? { uri, mimeType: artefact.contentType, text: body.toString('utf8') }
              : { uri, mimeType: artefact.contentType, blob: body.toString('base64') },
          },
        ],
        structuredContent: summary,
      };
    },
  },
];

/** A failure as a tool result: the API's error object, verbatim, flagged as an error. */
export function failureResult(error: McpToolError): ToolResult {
  const body = {
    error: {
      kind: error.kind,
      message: error.message,
      ...(error.detail === undefined ? {} : { detail: error.detail }),
      ...(error.currentVersion === undefined ? {} : { currentVersion: error.currentVersion }),
      ...(error.operation === undefined ? {} : { operation: error.operation }),
    },
  };
  return { ...json(body), isError: true };
}

/** The rate-limit class a tool call is charged to (SEC H2): the PDF/MusicXML tool is its own, tight class. */
export function toolRateClass(toolName: unknown): 'read' | 'write' | 'export' {
  if (toolName === 'export_score') return 'export';
  const tool = MCP_TOOLS.find((t) => t.name === toolName);
  return tool?.access === 'write' ? 'write' : 'read';
}
