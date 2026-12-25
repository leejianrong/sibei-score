import type { Operation } from '@sibei/api';
import type { Score } from '@sibei/model';
import { EXIT, exitCodeForKind } from './exit-codes.js';
import type { ExitCode } from './exit-codes.js';

/**
 * The HTTP client.
 *
 * The CLI is a host-side program talking HTTP to the API (ADR-0002) — **not a second write path**,
 * which is the entire point. It needs an HTTP client and it needs to handle a server that is not
 * running, both of which a file-editing CLI would not have needed. ADR-0002 names that as a real cost
 * of the decision, so it is handled here properly rather than as an afterthought.
 */

export const DEFAULT_BASE_URL = 'http://127.0.0.1:4321';

/**
 * A failure the CLI can report and exit on. Never a stack trace.
 *
 * The extra fields are flat rather than nested. The first version wrapped the server's whole error
 * object as `detail`, so `--json` came back with `detail.detail.detail` and an agent had to dig three
 * levels for the onsets — which defeats the point of structured errors (ADR-0008).
 */
export class CliError extends Error {
  readonly code: ExitCode;
  readonly kind: string;
  readonly detail: unknown;
  /** On a stale write: the version to re-read at (ADR-0003). */
  readonly currentVersion: number | undefined;
  /** 1-based position in a batch, when one operation of several was at fault. */
  readonly operation: number | undefined;

  constructor(
    code: ExitCode,
    kind: string,
    message: string,
    extra: { detail?: unknown; currentVersion?: number; operation?: number } = {},
  ) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.kind = kind;
    this.detail = extra.detail;
    this.currentVersion = extra.currentVersion;
    this.operation = extra.operation;
  }
}

export interface ServerError {
  kind: string;
  message: string;
  detail?: unknown;
  currentVersion?: number;
  operation?: number;
}

export interface Client {
  list(): Promise<{ scores: ScoreListingWire[] }>;
  read(id: string): Promise<{ score: Score; version: number; updatedAt: string }>;
  remove(id: string): Promise<void>;
  create(operations: Operation[]): Promise<ApplyWire>;
  /**
   * `expectedVersion` is **required**, not optional (ADR-0003, KAN-607). The server refuses a write
   * without one, and the compiler refusing one here is what stops this client being the reason
   * somebody rediscovers that at runtime.
   */
  apply(id: string, operations: Operation[], expectedVersion: number, options?: { dryRun?: boolean }): Promise<ApplyWire>;
  /**
   * Undo the last batch and redo the last undone one (V8a, ADR-0003). `expectedVersion` is required
   * for the same reason `apply`'s is: an undo carries the version it believes it is reverting, so it
   * cannot silently land on top of an edit that arrived since.
   */
  undo(id: string, expectedVersion: number): Promise<UndoWire>;
  redo(id: string, expectedVersion: number): Promise<UndoWire>;
  /** Fold the last `count` batches into one undoable unit (SIB2-282, the ADR-0003 amendment). */
  group(id: string, count: number, expectedVersion: number): Promise<UndoWire>;
  /**
   * Copy a chart to a new one with a fresh history (V8c). A library-lifecycle call, so it carries no
   * `expectedVersion` — it creates rather than mutates. `newId` is optional; the server mints one
   * from the source id when it is omitted.
   */
  duplicate(id: string, newId?: string): Promise<DuplicateWire>;
  exportScore(id: string, query: ExportQuery): Promise<Download>;
  /**
   * Import one or more page images as one chart (V11, Q26). Submits them as a single job (ADR-0001)
   * and polls it to a terminal status, returning the finished job — a `succeeded` one names the score
   * it produced, a `failed` one carries the diagnostic. Recognition is minutes long (ADR-0025), so a
   * caller runs this and waits, the CLI's equivalent of the browser's progress bar.
   */
  importImages(images: ImportImage[]): Promise<ImportJobWire>;
  /**
   * Import a NoteEvents v1 document (ADR-0040) as a draft. The file's bytes go up unchanged — the server
   * is the validator — and the job is polled like an image import. A malformed, unknown-major or
   * unsupported-instrument file is refused before any job exists, as a `CliError` carrying the server's
   * kind and message.
   */
  /** `splitPoint` is a piano file's hand-split pivot (SIB2-244), kept on the job. */
  importNoteEvents(document: Buffer, splitPoint?: number): Promise<ImportJobWire>;
  /**
   * Import a MusicXML file (SIB2-152; `.musicxml`, `.xml`, or a compressed `.mxl`) as a draft. The bytes go up
   * unchanged and the server validates and unpacks; a refused file is a `CliError` with the server's kind
   * (`invalid-musicxml`, `unsupported-musicxml`) and no job exists. What the codec dropped comes back as the
   * finished job's `diagnostic`.
   */
  importMusicXml(document: Buffer, compressed: boolean): Promise<ImportJobWire>;
  /**
   * Re-parse an imported chart (V14e): re-run OMR on its retained source images into a *new* draft,
   * with no re-upload. `POST /v1/scores/:id/reparse` enqueues a fresh job over the same scans (the
   * server reuses the existing blob keys), and this polls it to a terminal status like `importImages`
   * — a `succeeded` one names the new draft, a `failed` one carries the diagnostic. `engine` names the
   * recogniser to use (`oemer`/`heuristic`); omitted, the worker keeps its default.
   */
  reparse(id: string, engine?: string, splitPoint?: number): Promise<ImportJobWire>;
  /**
   * Audio jobs (SIB2-137): declare an upload, put the bytes where the server says (a presigned bucket URL
   * hosted, this API's own route locally), confirm, and return the queued job. It does **not** wait: a
   * transcription takes minutes on someone else's GPU, so the job id is the receipt and `audioShow` is how
   * you look again.
   */
  audioSubmit(upload: AudioUpload): Promise<AudioJobWire>;
  audioList(): Promise<{ jobs: AudioJobWire[] }>;
  audioShow(id: string): Promise<{ job: AudioJobWire }>;
  audioRetry(id: string): Promise<{ job: AudioJobWire }>;
  audioRemove(id: string): Promise<void>;
  /** This period's audio-seconds from the ledger (SIB2-139). */
  audioUsage(): Promise<{ usage: AudioUsageWire }>;
  health(): Promise<{ status: string; api: string }>;
  /** Who this server says is asking (V20b). `local` has no accounts; `hosted` names the user, or is a 401. */
  me(): Promise<MeWire>;
  /** Begin a device authorisation (V21a). The CLI keeps `deviceCode`; a person types `userCode`. */
  startDevice(request?: { scopes?: readonly string[]; name?: string }): Promise<DeviceStartWire>;
  /** One poll. Pending and slow-down are answers, not failures; a token is returned exactly once. */
  pollDevice(deviceCode: string): Promise<DevicePollWire>;
}

/** What `audioSubmit` uploads. */
export interface AudioUpload {
  filename: string;
  bytes: Buffer;
  contentType: string;
  instrument?: string;
  durationSeconds?: number;
}

/** `GET /v1/audio/usage`. */
export interface AudioUsageWire {
  periodStart: string;
  periodEnd: string;
  seconds: number;
  /** The allowance for the period in audio-seconds, or null when this user has none. */
  capSeconds: number | null;
  jobs: number;
}

/** An audio job as the server sends it to its owner (no lease token, no raw result in listings). */
export interface AudioJobWire {
  id: string;
  status: 'awaiting-upload' | 'queued' | 'running' | 'succeeded' | 'failed';
  filename: string | null;
  contentType: string;
  sizeBytes: number;
  instrument: string | null;
  attempts: number;
  diagnosticKind: string | null;
  diagnostic: string | null;
  progress: { stage: string; fraction: number } | null;
  durationSeconds: number | null;
  scoreId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `GET /v1/me`. */
export interface MeWire {
  mode: 'local' | 'hosted';
  user?: { id: string; login: string; name: string | null };
  photoImport?: boolean;
}

/** `POST /v1/auth/device`. */
export interface DeviceStartWire {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export type DevicePollWire =
  | { status: 'pending' }
  | { status: 'slow-down' }
  | { status: 'authorized'; accessToken: string; tokenId: string; scopes: string[]; expiresAt: string };

/** One page to import: its bytes, a filename for provenance, and the media type from its extension. */
export interface ImportImage {
  filename: string;
  bytes: Buffer;
  contentType: string;
}

/** `GET /v1/imports/:id` and the submit reply (V10/V11). Only the fields the CLI reads are typed. */
export interface ImportJobWire {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  imageKeys: string[];
  attempts: number;
  diagnostic: string | null;
  /** The score the import produced, once it has succeeded (V11); null while running or on failure. */
  scoreId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** How often the import verb polls the job while it runs. Recognition is minutes, so this is unhurried. */
const IMPORT_POLL_MS = 500;

/**
 * The export query, as strings, straight from the command line.
 *
 * **Nothing here is validated locally**, which is the same rule the rest of this CLI follows: the
 * server owns what a paper or a face *is*, and a client that had its own opinion could disagree
 * with it (ADR-0002). An unrecognised value comes back as a 422 carrying the list of what this
 * build can produce, which is a better answer than anything the CLI could have made up.
 */
export interface ExportQuery {
  format?: string;
  paper?: string;
  font?: string;
  /** The written part to render — a transposing instrument, or `concert` (the default). */
  instrument?: string;
  /** `none` or a position such as `top-right` (SIB2-171). */
  pagenumbers?: string;
  /** `n`, `page` or `of`. */
  pagenumberformat?: string;
  /** `yes` or `no`: whether page 1 is numbered. */
  pagenumberfirst?: string;
  /** Which page an `svg` export is, from 1 (SIB2-190). */
  page?: string;
  /** `no` leaves bar numbers off the PDF (SIB2-191). */
  barnumbers?: string;
  /** `yes` fills the last page with empty staves (SIB2-181). */
  blankstaves?: string;
  written?: string;
  /** A saved part view by name (SIB2-314): its own instrument and bars to a line. */
  view?: string;
}

/** Bytes off the wire, plus what the server called them. */
export interface Download {
  bytes: Buffer;
  /**
   * The server's own download name, out of `Content-Disposition`. A *suggestion*: it is sanitised
   * at the source, but it arrives over a socket and the CLI turns it into a path, so it is checked
   * again before anything is written (`output.ts`).
   */
  filename: string;
  contentType: string;
  /** How many pages the chart has, off `x-sibei-pages`: sent with an SVG export, which is one page at a time. */
  pages?: number;
}

export interface ScoreListingWire {
  id: string;
  title: string;
  composer: string;
  key: string;
  version: number;
  updatedAt: string;
}

export interface ApplyWire {
  scoreId: string;
  version: number;
  changed: string[];
  applied: Operation[];
  /** Present on a dry run only (SIB2-293). */
  dryRun?: true;
  invalidBars?: number[];
}

/** `POST /v1/scores/:id/undo|redo` (V8a). `moved` is false at the undo floor and the redo head. */
export interface UndoWire {
  scoreId: string;
  version: number;
  changed: string[];
  moved: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

/** `POST /v1/scores/:id/duplicate` (V8c): the new chart's id and its starting version. */
export interface DuplicateWire {
  scoreId: string;
  version: number;
  sourceId: string;
}

export interface ClientOptions {
  /**
   * The API token to present to *this* server (V21). Sent as `Authorization: Bearer` on every request, and
   * on none to any other server: the caller resolves it for `baseUrl` (`credentials.ts` files tokens by
   * server), so a token cannot follow a `--url` somewhere it was not issued.
   */
  token?: string;
}

/** Is this URL one a bearer token may travel to: https, or plain http to this machine (SEC, low)? */
export function tokenMayTravelTo(baseUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return true; // not ours to judge here: the request itself will fail with a clear error
  }
  if (url.protocol === 'https:') return true;
  const host = url.hostname.toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '[::1]' || host === '::1';
}

export function createClient(baseUrl: string = DEFAULT_BASE_URL, options: ClientOptions = {}): Client {
  if (options.token !== undefined && !tokenMayTravelTo(baseUrl) && process.env.SBSCORE_ALLOW_INSECURE_TOKEN !== '1') {
    throw new CliError(
      EXIT.usage,
      'insecure-url',
      `refusing to send a token to ${baseUrl}: it is plain http to another machine, so anyone on the path could read it. ` +
        `Use an https URL, or set SBSCORE_ALLOW_INSECURE_TOKEN=1 if you really mean it.`,
    );
  }
  const authorization: Record<string, string> = options.token === undefined ? {} : { authorization: `Bearer ${options.token}` };

  async function send(method: string, path: string, body?: unknown, rawJson?: Buffer, contentType = 'application/json'): Promise<Response> {
    const payload = rawJson !== undefined ? new Uint8Array(rawJson) : body === undefined ? undefined : JSON.stringify(body);
    try {
      return await fetch(`${baseUrl}${path}`, {
        method,
        ...(payload === undefined ? {} : { body: payload }),
        headers: { ...authorization, ...(payload === undefined ? {} : { 'content-type': contentType }) },
      });
    } catch (error) {
      // The one failure a file-editing CLI would not have had. Say what to do about it.
      throw new CliError(
        EXIT.noServer,
        'no-server',
        `cannot reach the sbscore server at ${baseUrl}. Start it with \`sbscore serve\`, or point this ` +
          `at a running one with --url or SBSCORE_URL.`,
        { detail: error instanceof Error ? error.message : undefined },
      );
    }
  }

  /**
   * A failure body into a `CliError`. Shared by the JSON calls and the byte-returning one, so an
   * export that asks for a paper this build cannot produce reports exactly what a bad address
   * reports — the server's own words and the server's own `detail`.
   */
  function fail(status: number, text: string): never {
    const error = (safeParse(text) as { error?: ServerError }).error;
    if (error === undefined) {
      throw new CliError(EXIT.usage, 'unknown', `the server answered ${status}`);
    }
    // The server's own message, verbatim. Both surfaces print the same words because neither
    // rewrites them (PLAN.md).
    // A 401 is the server saying it does not know who is asking. Its own words stay (both surfaces say the
    // same thing); what the CLI adds is the one thing it knows that the server does not, which is the cure.
    const message =
      status === 401
        ? `${error.message}. ${options.token === undefined ? 'You are not signed in' : 'This credential was refused (revoked or expired)'}: run \`sbscore auth login\`.`
        : error.message;
    throw new CliError(exitCodeForKind(error.kind), error.kind, message, {
      detail: error.detail,
      ...(error.currentVersion === undefined ? {} : { currentVersion: error.currentVersion }),
      ...(error.operation === undefined ? {} : { operation: error.operation }),
    });
  }

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await send(method, path, body);
    if (response.status === 204) return undefined as T;

    const text = await response.text();
    if (!response.ok) fail(response.status, text);
    return (text === '' ? {} : safeParse(text)) as T;
  }

  /**
   * Poll a queued/running import job to a terminal status (V11/V14e). Shared by `importImages` and
   * `reparse`: the job is durable server-side (ADR-0001), so this is a read loop, not the work — the
   * recogniser runs in the background whether or not the CLI is watching, so a caller runs this and
   * waits, the CLI's equivalent of the browser's progress bar.
   */
  async function pollJob(job: ImportJobWire): Promise<ImportJobWire> {
    let current = job;
    while (current.status === 'queued' || current.status === 'running') {
      await new Promise((resolve) => setTimeout(resolve, IMPORT_POLL_MS));
      current = (await call<{ job: ImportJobWire }>('GET', `/v1/imports/${encodeURIComponent(current.id)}`)).job;
    }
    return current;
  }

  /**
   * The one call that does not come back as JSON. A PDF is bytes, so it is read as bytes and never
   * decoded — an artefact that went through `JSON.parse` on its way past would be a corrupted one.
   * A failure is still JSON, which is why the not-ok branch comes first.
   */
  async function download(path: string): Promise<Download> {
    const response = await send('GET', path);
    if (!response.ok) fail(response.status, await response.text());
    return {
      bytes: Buffer.from(await response.arrayBuffer()),
      filename: filenameFrom(response.headers.get('content-disposition')),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      ...pagesFrom(response.headers.get('x-sibei-pages')),
    };
  }

  return {
    health: () => call('GET', '/v1/health'),
    me: () => call('GET', '/v1/me'),
    startDevice: (request = {}) => call('POST', '/v1/auth/device', request),
    async pollDevice(deviceCode: string): Promise<DevicePollWire> {
      try {
        const granted = await call<Omit<Extract<DevicePollWire, { status: 'authorized' }>, 'status'>>(
          'POST',
          '/v1/auth/device/token',
          { deviceCode },
        );
        return { status: 'authorized', ...granted };
      } catch (error) {
        if (error instanceof CliError && error.kind === 'authorization-pending') return { status: 'pending' };
        if (error instanceof CliError && error.kind === 'slow-down') return { status: 'slow-down' };
        throw error;
      }
    },
    list: () => call('GET', '/v1/scores'),
    read: (id) => call('GET', `/v1/scores/${encodeURIComponent(id)}`),
    remove: (id) => call('DELETE', `/v1/scores/${encodeURIComponent(id)}`),
    create: (operations) => call('POST', '/v1/scores', { operations }),
    apply: (id, operations, expectedVersion, options) =>
      call('POST', `/v1/scores/${encodeURIComponent(id)}/ops`, {
        operations,
        expectedVersion,
        ...(options?.dryRun === true ? { dryRun: true } : {}),
      }),
    undo: (id, expectedVersion) =>
      call('POST', `/v1/scores/${encodeURIComponent(id)}/undo`, { expectedVersion }),
    redo: (id, expectedVersion) =>
      call('POST', `/v1/scores/${encodeURIComponent(id)}/redo`, { expectedVersion }),
    group: (id, count, expectedVersion) =>
      call('POST', `/v1/scores/${encodeURIComponent(id)}/group`, { count, expectedVersion }),
    duplicate: (id, newId) =>
      call('POST', `/v1/scores/${encodeURIComponent(id)}/duplicate`, newId === undefined ? {} : { id: newId }),
    async importImages(images: ImportImage[]): Promise<ImportJobWire> {
      const form = new FormData();
      for (const image of images) {
        form.append('images', new Blob([new Uint8Array(image.bytes)], { type: image.contentType }), image.filename);
      }
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/v1/imports`, { method: 'POST', body: form, headers: authorization });
      } catch (error) {
        throw new CliError(
          EXIT.noServer,
          'no-server',
          `cannot reach the sbscore server at ${baseUrl}. Start it with \`sbscore serve\`, or point this ` +
            `at a running one with --url or SBSCORE_URL.`,
          { detail: error instanceof Error ? error.message : undefined },
        );
      }
      const text = await response.text();
      if (!response.ok) fail(response.status, text);
      let job = (safeParse(text) as { job: ImportJobWire }).job;

      return await pollJob(job);
    },
    async importNoteEvents(document: Buffer, splitPoint?: number): Promise<ImportJobWire> {
      const response = await send('POST', splitPoint === undefined ? '/v1/imports' : `/v1/imports?splitPoint=${splitPoint}`, undefined, document);
      const text = await response.text();
      if (!response.ok) fail(response.status, text);
      return await pollJob((safeParse(text) as { job: ImportJobWire }).job);
    },
    async importMusicXml(document: Buffer, compressed: boolean): Promise<ImportJobWire> {
      const type = compressed ? 'application/vnd.recordare.musicxml' : 'application/vnd.recordare.musicxml+xml';
      const response = await send('POST', '/v1/imports', undefined, document, type);
      const text = await response.text();
      if (!response.ok) fail(response.status, text);
      return await pollJob((safeParse(text) as { job: ImportJobWire }).job);
    },
    async reparse(id: string, engine?: string, splitPoint?: number): Promise<ImportJobWire> {
      const body = { ...(engine === undefined ? {} : { engine }), ...(splitPoint === undefined ? {} : { splitPoint }) };
      const started = (await call<{ job: ImportJobWire }>('POST', `/v1/scores/${encodeURIComponent(id)}/reparse`, body)).job;
      return await pollJob(started);
    },
    async audioSubmit(upload: AudioUpload): Promise<AudioJobWire> {
      const declared = await call<{ job: AudioJobWire; upload: { url: string; method: string; headers: Record<string, string>; viaApi: boolean } }>(
        'POST',
        '/v1/audio/jobs',
        {
          filename: upload.filename,
          contentType: upload.contentType,
          sizeBytes: upload.bytes.length,
          ...(upload.instrument === undefined ? {} : { instrument: upload.instrument }),
          ...(upload.durationSeconds === undefined ? {} : { durationSeconds: upload.durationSeconds }),
        },
      );
      const target = declared.upload;
      // A presigned URL is the bucket's: the token must not follow it there. Only this API's own route
      // carries the credential (the token is for the server that issued it, V21).
      const own = target.viaApi;
      let response: Response;
      try {
        response = await fetch(own ? `${baseUrl}${target.url}` : target.url, {
          method: target.method,
          headers: { ...(own ? authorization : {}), ...target.headers },
          body: new Uint8Array(upload.bytes),
        });
      } catch (error) {
        throw new CliError(EXIT.noServer, 'no-server', `cannot reach ${own ? `the sbscore server at ${baseUrl}` : 'the upload target'}.`, {
          detail: error instanceof Error ? error.message : undefined,
        });
      }
      if (!response.ok) {
        const text = await response.text();
        if (own) fail(response.status, text);
        throw new CliError(EXIT.usage, 'upload-failed', `the upload target refused the audio (${response.status})`);
      }
      return (await call<{ job: AudioJobWire }>('POST', `/v1/audio/jobs/${encodeURIComponent(declared.job.id)}/uploaded`)).job;
    },
    audioList: () => call('GET', '/v1/audio/jobs'),
    audioShow: (id) => call('GET', `/v1/audio/jobs/${encodeURIComponent(id)}`),
    audioRetry: (id) => call('POST', `/v1/audio/jobs/${encodeURIComponent(id)}/retry`),
    audioUsage: () => call('GET', '/v1/audio/usage'),
    audioRemove: (id) => call('DELETE', `/v1/audio/jobs/${encodeURIComponent(id)}`),
    exportScore: (id, query) => {
      // Only what was asked for. Restating the server's defaults here would be two places that
      // have to agree about what a default is, and the query is the export cache's key (Q81).
      const search = new URLSearchParams(
        Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined),
      );
      const suffix = search.size === 0 ? '' : `?${search.toString()}`;
      return download(`/v1/scores/${encodeURIComponent(id)}/export${suffix}`);
    },
  };
}

/** The `x-sibei-pages` count as an optional field, only when it is a plain positive number. */
function pagesFrom(header: string | null): { pages?: number } {
  return header !== null && /^[1-9]\d{0,3}$/.test(header) ? { pages: Number(header) } : {};
}

/** `attachment; filename="Body and Soul.pdf"` -> `Body and Soul.pdf`, or nothing at all. */
function filenameFrom(header: string | null): string {
  return /filename="([^"]*)"/.exec(header ?? '')?.[1] ?? '';
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
