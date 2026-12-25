import { MUSIC_FONT_NAMES } from '@sibei/engrave';
import type { MusicFontName } from '@sibei/engrave';
import { PAGE_NUMBER_FORMATS, PAGE_NUMBER_POSITIONS, PAPER_SIZES } from '@sibei/layout';
import type { PageNumberSettings, Paper } from '@sibei/layout';
import type {
  AccidentalDisplay,
  Articulation,
  Clef,
  Clip,
  Duration,
  Dynamic,
  EndBarline,
  EndingRole,
  Id,
  KeySignature,
  NoteValue,
  NavKind,
  Score,
  StartBarline,
  StaffType,
} from '@sibei/model';

/**
 * The UI's whole relationship with the server: an HTTP client of `/v1/` (ADR-0002). It holds no
 * store, and in this slice it does not write — every request below is a GET.
 *
 * **Same-origin, always.** The path is relative, so the browser never makes a cross-origin
 * request and the API never has to send a CORS header to satisfy one. In development the Vite
 * server proxies `/v1` to the API; see `vite.config.ts` for why that is the design and not a
 * workaround.
 */

const V1 = '/v1';

/**
 * One row of the library, as `GET /v1/scores` serves it.
 *
 * Declared here rather than imported from `@sibei/api`, which is where the server's own
 * `ScoreListing` lives: that package holds the store and the SQLite adapter, and a browser
 * bundle has no business resolving it even for a type. This is the **wire** shape, and the API
 * test is what pins the two together.
 */
export interface ScoreListing {
  id: Id;
  title: string;
  composer: string;
  /** Compact form — `Db`, `F#m`, `C`. See `formatKeySignature`. */
  key: string;
  version: number;
  updatedAt: string;
}

/** `GET /v1/scores/:id`: the document, plus the row state around it. */
export interface ScoreRecord {
  score: Score;
  /** Optimistic concurrency (ADR-0003) — not the document's `schemaVersion`, which is its shape. */
  version: number;
  updatedAt: string;
}

/**
 * Every error body the API emits is `{error: {kind, message, detail}}` (ADR-0008), so the client
 * carries the structured half through rather than flattening it to a sentence. `currentVersion`
 * is promoted the same way the API promotes it (`packages/api/src/http/problems.ts`): present
 * only on a 409 from a stale write, and it is what to re-read at (ADR-0003).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly kind: string;
  readonly detail: unknown;
  readonly currentVersion: number | undefined;

  constructor(status: number, kind: string, message: string, detail: unknown, currentVersion?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.kind = kind;
    this.detail = detail;
    this.currentVersion = currentVersion;
  }
}

/** The server could not be reached at all — almost always "it is not running". */
export class OfflineError extends Error {
  constructor(cause: unknown) {
    super('nothing answered at /v1/. The API is probably not running.');
    this.name = 'OfflineError';
    this.cause = cause;
  }
}

/**
 * Who is signed in (V20b). `GET /v1/me` answers `{mode:'local'}` on a local install — there are no
 * accounts to name — and `{mode:'hosted', user}` for a live hosted session; a hosted request with no
 * session is a 401, which the caller reads as "show the sign-in gate", not as a failure. The wire
 * shape, restated here for the reason `ScoreListing` is.
 */
export interface Me {
  mode: 'local' | 'hosted';
  user?: { id: string; login: string; name: string | null };
  /** Present, and `false`, only when this service takes no photos (SIB2-201). Absent means yes. */
  photoImport?: boolean;
  /** Hosted only (SIB2-207): redirect hosts the server treats as known MCP clients. The consent page warns on the rest. */
  mcpKnownHosts?: string[];
}

export async function getMe(): Promise<Me> {
  return await getJson<Me>(`${V1}/me`);
}

/** End the session. 204 whether or not there was one, so signing out twice is not an error. */
export async function signOut(): Promise<void> {
  await sendNoBody('POST', `${V1}/auth/logout`);
}

/** End every session of this account (SIB2-223). A cookie call: the server refuses a token here. */
export async function signOutEverywhere(): Promise<void> {
  await sendNoBody('POST', `${V1}/auth/logout-all`);
}

/**
 * API tokens (V21b), the browser's half of what `sbscore auth` does from a terminal. A signed-in browser
 * approves the code a CLI printed, and lists and revokes the tokens that came of it. **The token itself
 * never reaches the page:** the CLI collects it by polling, and a listing carries only what a person needs
 * to recognise one. The wire shapes, restated here for the reason `ScoreListing` is.
 */
export interface ApiTokenView {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

export async function approveDevice(approval: { userCode: string; name: string; scopes: readonly string[] }): Promise<void> {
  await sendBody('POST', `${V1}/auth/device/approve`, approval);
}

/**
 * Say yes or no to an MCP client's authorisation request (V22a). The server validates the request again
 * and answers where to send the browser — the client's redirect URI with a code, or with `access_denied`.
 * The page navigates there; nothing here sees the code.
 */
export async function decideAuthorization(params: Record<string, string>, approve: boolean): Promise<string> {
  return (await postJson<{ redirectTo: string }>(`${V1}/auth/oauth/approve`, { ...params, approve })).redirectTo;
}

/**
 * Delete the signed-in account and everything it owns (V25). The login is typed back as confirmation and
 * the server checks it; the session cookie is what authorises it (a token cannot).
 */
export async function deleteAccount(confirm: string): Promise<void> {
  await sendBody('DELETE', `${V1}/auth/account`, { confirm });
}

/**
 * An audio job as `GET /v1/audio/jobs` serves it (SIB2-137). The wire shape, restated here for the
 * reason `ScoreListing` is: a browser bundle has no business resolving `@sibei/api`.
 */
export interface AudioJobView {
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

interface AudioUploadTarget {
  url: string;
  method: string;
  headers: Record<string, string>;
  viaApi: boolean;
}

export interface AudioUsageView {
  periodStart: string;
  periodEnd: string;
  seconds: number;
  capSeconds: number | null;
  jobs: number;
}

export async function getAudioUsage(): Promise<AudioUsageView> {
  return (await getJson<{ usage: AudioUsageView }>(`${V1}/audio/usage`)).usage;
}

export async function listAudioJobs(): Promise<AudioJobView[]> {
  return (await getJson<{ jobs: AudioJobView[] }>(`${V1}/audio/jobs`)).jobs;
}

/**
 * Declare the upload, put the bytes where the server says (a presigned bucket URL when hosted, this API's
 * own route locally — the bytes never cross the API in the first case), and confirm. Returns the queued job.
 * A presigned URL is the bucket's, so it gets no credentials; only our own route carries the session.
 */
export async function submitAudio(file: File, instrument: string | null): Promise<AudioJobView> {
  const declared = await postJson<{ job: AudioJobView; upload: AudioUploadTarget }>(`${V1}/audio/jobs`, {
    filename: file.name,
    contentType: file.type,
    sizeBytes: file.size,
    ...(instrument === null ? {} : { instrument }),
  });
  let response: Response;
  try {
    response = await fetch(declared.upload.url, {
      method: declared.upload.method,
      headers: declared.upload.headers,
      body: file,
      credentials: declared.upload.viaApi ? 'same-origin' : 'omit',
    });
  } catch (cause) {
    throw new OfflineError(cause);
  }
  if (!response.ok) {
    if (declared.upload.viaApi) throw await failureFrom(response);
    throw new ApiError(response.status, 'upload-failed', 'The upload was refused. Try again.', undefined);
  }
  return (await postJson<{ job: AudioJobView }>(`${V1}/audio/jobs/${encodeURIComponent(declared.job.id)}/uploaded`, {})).job;
}

export async function retryAudio(id: string): Promise<AudioJobView> {
  return (await postJson<{ job: AudioJobView }>(`${V1}/audio/jobs/${encodeURIComponent(id)}/retry`, {})).job;
}

export async function deleteAudio(id: string): Promise<void> {
  await sendNoBody('DELETE', `${V1}/audio/jobs/${encodeURIComponent(id)}`);
}

export async function listApiTokens(): Promise<ApiTokenView[]> {
  return (await getJson<{ tokens: ApiTokenView[] }>(`${V1}/auth/tokens`)).tokens;
}

export async function revokeApiToken(id: string): Promise<void> {
  await sendNoBody('DELETE', `${V1}/auth/tokens/${encodeURIComponent(id)}`);
}

/**
 * Where "Sign in with GitHub" goes. A plain navigation, not a fetch: the whole OAuth round trip is
 * server-side and ends back on `/` with a cookie, so no GitHub token or code ever touches this bundle.
 */
export const SIGN_IN_PATH = `${V1}/auth/github/login`;

/**
 * Hear about every 401 the API answers. A request that comes back 401 means the session this tab
 * relied on is gone (it expired, or it was ended in another tab). The shell decides what that means
 * for what is on screen; this module only reports it, once, from the one place every failure passes.
 */
const sessionEnded = new Set<() => void>();

export function onSessionEnded(listener: () => void): () => void {
  sessionEnded.add(listener);
  return () => sessionEnded.delete(listener);
}

export async function listScores(): Promise<ScoreListing[]> {
  const body = await getJson<{ scores: ScoreListing[] }>(`${V1}/scores`);
  return body.scores;
}

export async function getScore(id: Id): Promise<ScoreRecord> {
  return await getJson<ScoreRecord>(`${V1}/scores/${encodeURIComponent(id)}`);
}

/**
 * A score's import provenance (V14b) — the seam the split-pane review opens on (ADR-0019). `GET
 * /v1/scores/:id/source` answers `{ jobId, imageCount }` for a chart that came from a scan and
 * `{ jobId: null, imageCount: 0 }` for one that did not; it never 404s, because the score view asks
 * it of every chart and a scan-less chart is the common case, not an error. When there is a scan the
 * review pane fetches each page from {@link sourceImageUrl}. This is the **wire** shape restated here
 * for the same reason `ScoreListing` is: a browser bundle may not resolve `@sibei/api`.
 */
export interface ScoreSource {
  jobId: Id | null;
  imageCount: number;
  /** `note-events` for an audio draft, which has no scan but can be split between the hands again (SIB2-244). */
  kind?: 'note-events';
}

export async function getScoreSource(id: Id): Promise<ScoreSource> {
  return await getJson<ScoreSource>(`${V1}/scores/${encodeURIComponent(id)}/source`);
}

/**
 * The URL of one retained source page (V14a's `GET /v1/imports/:jobId/images/:index`), for the
 * `<img>` the review pane draws. Same-origin and relative like every other request here, so the
 * browser never makes a cross-origin fetch and the bytes come back with the content-type the server
 * recovered from them (ADR-0029). The index is a plain non-negative integer the server validates.
 */
export function sourceImageUrl(jobId: Id, index: number): string {
  return `${V1}/imports/${encodeURIComponent(jobId)}/images/${index}`;
}

/**
 * Library lifecycle (V8c). Delete destroys a chart and its log (ADR-0003) — irreversible, which is
 * why the library asks first. Duplicate copies a chart to a new one with a fresh history; the server
 * mints the new id, and the caller re-reads the list rather than trusting the returned shape, the
 * same discipline as an edit.
 */
export async function deleteScore(id: Id): Promise<void> {
  await sendNoBody('DELETE', `${V1}/scores/${encodeURIComponent(id)}`);
}

/**
 * Start a chart (SIB2-270): `POST /v1/scores` with a batch whose first operation is `score.create`,
 * the same request `sbscore new` sends. Resolves with the new chart's id.
 */
export async function createScore(operations: readonly Operation[]): Promise<Id> {
  return (await postJson<{ scoreId: Id }>(`${V1}/scores`, { operations })).scoreId;
}

export interface DuplicateResult {
  scoreId: Id;
  version: number;
  sourceId: Id;
}

export async function duplicateScore(id: Id): Promise<DuplicateResult> {
  return await postJson<DuplicateResult>(`${V1}/scores/${encodeURIComponent(id)}/duplicate`, {});
}

/**
 * OMR import (V11, R5). The one library affordance that *creates* a chart from the browser: pick one
 * or more page images (Q26), and the server recognises them into a new draft score (ADR-0019).
 *
 * The images go up as `multipart/form-data`, exactly what a file `<input multiple>` produces — the
 * one place this client sends something other than JSON, so it has its own small poster below rather
 * than bending `postJson`. The job is durable (ADR-0001), so the caller submits, then polls
 * `getImport` to a terminal status while the recogniser runs (minutes, ADR-0025). The **wire** shape
 * is restated here for the same reason `ScoreListing` is: the browser bundle may not resolve
 * `@sibei/api`.
 */
export interface ImportJobView {
  id: Id;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  imageKeys: string[];
  attempts: number;
  diagnostic: string | null;
  /** The score the import produced, once it has succeeded (V11); null while running or on failure. */
  scoreId: Id | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export async function submitImport(files: readonly File[]): Promise<ImportJobView> {
  const form = new FormData();
  for (const file of files) form.append('images', file, file.name);

  let response: Response;
  try {
    response = await fetch(`${V1}/imports`, { method: 'POST', body: form, headers: { accept: 'application/json' } });
  } catch (cause) {
    throw new OfflineError(cause);
  }
  if (!response.ok) throw await failureFrom(response);
  return ((await response.json()) as { job: ImportJobView }).job;
}

/**
 * Import a NoteEvents v1 file from the audio engine (ADR-0040) — the same affordance as a photo, a
 * different file. The bytes go up as `application/json` and the server validates them; a malformed,
 * unknown-version or unsupported-instrument file is a 422 whose message surfaces as the import error.
 * No OMR worker is involved, so this works on a server started without one.
 */
export async function submitNoteEvents(files: File | File[], splitPoint?: number): Promise<ImportJobView> {
  let response: Response;
  try {
    // Several files are one stem each (SIB2-147): sent as one JSON array the server checks as a set.
    const list = Array.isArray(files) ? files : [files];
    const body: Blob | string = list.length === 1 ? list[0]! : `[${(await Promise.all(list.map((f) => f.text()))).map((t) => t.trim()).join(',')}]`;
    response = await fetch(splitPoint === undefined ? `${V1}/imports` : `${V1}/imports?splitPoint=${splitPoint}`, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
    });
  } catch (cause) {
    throw new OfflineError(cause);
  }
  if (!response.ok) throw await failureFrom(response);
  return ((await response.json()) as { job: ImportJobView }).job;
}

/** A chosen file is a NoteEvents document rather than a scan: by extension or media type, never by content. */
export function isNoteEventsFile(file: File): boolean {
  return file.type === 'application/json' || file.name.toLowerCase().endsWith('.json');
}

/**
 * Import a MusicXML file (SIB2-152): `.musicxml`, `.xml` or a compressed `.mxl`. The bytes go up with a MusicXML
 * media type and the server validates and unpacks them; a refused file is a 422 whose message becomes the import
 * error. No OMR worker is involved. What the codec dropped comes back as the finished job's `diagnostic`.
 */
export async function submitMusicXml(file: File): Promise<ImportJobView> {
  let response: Response;
  try {
    response = await fetch(`${V1}/imports`, {
      method: 'POST',
      body: file,
      headers: {
        'content-type': file.name.toLowerCase().endsWith('.mxl') ? 'application/vnd.recordare.musicxml' : 'application/vnd.recordare.musicxml+xml',
        accept: 'application/json',
      },
    });
  } catch (cause) {
    throw new OfflineError(cause);
  }
  if (!response.ok) throw await failureFrom(response);
  return ((await response.json()) as { job: ImportJobView }).job;
}

/** A chosen file is MusicXML: by extension or media type, never by content (the server decides). */
export function isMusicXmlFile(file: File): boolean {
  return /\.(musicxml|xml|mxl)$/i.test(file.name) || /xml|musicxml/.test(file.type);
}

export async function getImport(id: Id): Promise<ImportJobView> {
  const body = await getJson<{ job: ImportJobView }>(`${V1}/imports/${encodeURIComponent(id)}`);
  return body.job;
}

/**
 * The recognition engines a re-parse may pick (V14e). The **wire** list, restated for the same reason
 * `ScoreListing` is — the browser bundle may not resolve `@sibei/api` (`tests/arch`) — and it mirrors
 * the API's `REPARSE_ENGINES`. `oemer` first: the default, the higher-accuracy one where RAM allows;
 * `heuristic` is the dependency-light dev/test engine for a small host. A name here the server does
 * not know is a 422, the same no-fallback bargain paper and face make.
 */
export interface ReparseEngine {
  value: string;
  label: string;
}

export const REPARSE_ENGINES: readonly ReparseEngine[] = [
  { value: 'oemer', label: 'oemer' },
  { value: 'heuristic', label: 'heuristic' },
];

/**
 * Re-parse an imported chart (V14e, ADR-0019): `POST /v1/scores/:id/reparse` re-runs OMR on the
 * chart's retained source scans into a **new** draft — nothing is re-uploaded, and the original chart
 * and any corrections on it survive. `engine` picks the recogniser (one of {@link REPARSE_ENGINES});
 * omitted, the worker keeps its default. The job is durable (ADR-0001), so the caller submits, then
 * polls `getImport` to a terminal status while the recogniser runs, and opens `job.scoreId` on
 * success — exactly the shape the library's import affordance already uses.
 */
export async function reparseScore(id: Id, engine?: string): Promise<ImportJobView> {
  const body = engine === undefined ? {} : { engine };
  return await postReparse(id, body);
}

/** Re-split a piano NoteEvents draft at another pitch (SIB2-244): a new draft over the stored document, no re-upload. */
export async function resplitScore(id: Id, splitPoint: number): Promise<ImportJobView> {
  return await postReparse(id, { splitPoint });
}

async function postReparse(id: Id, body: Record<string, unknown>): Promise<ImportJobView> {
  const result = await postJson<{ job: ImportJobView }>(`${V1}/scores/${encodeURIComponent(id)}/reparse`, body);
  return result.job;
}

/**
 * The write side (V4c). Declared here rather than imported from `@sibei/api`'s
 * `packages/api/src/ops/operations.ts` — the same reason `ScoreListing` and `ScoreRecord` above
 * are the wire shape rather than an import: `@sibei/api` also holds the store and the applier,
 * and a browser bundle has no business resolving that package even for a type
 * (`tests/arch/framework-free.test.ts` bans the string `@sibei/api` from this package outright).
 * `Duration` and `AccidentalDisplay` come from `@sibei/model` instead, which the UI already
 * depends on and which is framework-free by the same rule.
 *
 * **Deliberately only the verbs the inspector needs.** V4c added the note and rest edits; V5e
 * adds `chord.set` and `chord.rm` for the chord inspector; V6e `transpose`; V7c the structure
 * verbs the Structure panel drives — `section.set`/`section.rm`, `barline.set`,
 * `ending.set`/`ending.rm`; SIB2-166 `tuplet.set`/`tuplet.rm`; SIB2-186 `bar.add`/`bar.rm`; SIB2-172/163/178 `meta.set` for the title block, page footer and chord style. SIB2-270 gave `score.create` its
 * control (the library's New chart), closing the last Q79 exception.
 * Slice 5b adds `note.add` (the bar panel's Add note) and the part, staff, voice, clef and instrument verbs.
 */
export interface NoteSetPayload {
  pitch?: string;
  duration?: Duration;
  accidental?: AccidentalDisplay;
  /** Pin the spelling so it survives a transpose (ADR-0017). V6e. */
  spellingPinned?: boolean;
  tie?: 'none' | 'start' | 'stop' | 'both';
  articulations?: Articulation[];
}

export interface RestAddPayload {
  duration: Duration;
}

export interface ChordSetPayload {
  text: string;
  /** Pin the root's spelling so it survives a transpose (ADR-0017). V6e. */
  spellingPinned?: boolean;
}

/** The concert key to transpose the whole chart into — a mutation, logged and undoable (ADR-0016). */
export interface TransposePayload {
  to: KeySignature;
}

/** Structure verbs (V7c). All target a whole-bar address (`bar7`), the way the CLI's do. */
export interface SectionSetPayload {
  /** Null clears the rehearsal letter; omitted keeps it on an upsert. */
  letter?: string | null;
  name?: string | null;
}

export interface BarlineSetPayload {
  start?: StartBarline;
  end?: EndBarline;
}

export interface EndingSetPayload {
  numbers: number[];
  role: EndingRole;
}

/** The page footer on `meta.set` (SIB2-172) — the one meta field the score view edits. Empty or null removes it. */
export interface MetaSetPayload {
  /** The title block (SIB2-178). An empty style (null) removes the line. */
  title?: string;
  subtitle?: string | null;
  composer?: string;
  arranger?: string | null;
  style?: string | null;
  footer?: string | null;
  footerPages?: 'first' | 'last' | 'all';
  /** Where the clef and key signature are drawn (SIB2-173). */
  signaturePolicy?: 'every' | 'first' | 'page';
  /** Bars to a line (SIB2-174); null restores the four-bar grid. */
  barsPerSystem?: number | null;
  /** The chord symbology (SIB2-163); `standard` clears it. */
  chordStyle?: 'standard' | 'dash' | 'words' | 'real-book';
  layout?: 'lead-sheet' | 'score' | null;
  /** Print each part's name at the left of its staves (SIB2-286). */
  showInstrumentNames?: boolean | null;
  chordDiagrams?: boolean | null;
  /** The tempo mark (SIB2-177); null removes it. */
  tempo?: { unit: { value: number; dots: number }; bpm: number } | null;
}

export type Operation =
  | {
      type: 'score.create';
      payload: {
        id: string;
        title?: string;
        composer?: string;
        key?: KeySignature;
        time?: { beats: number; beatValue: NoteValue };
        barCount?: number;
        pickup?: boolean;
        /** Start from instrument presets, top to bottom (SIB2-288): `piano`, `bass`, `drums`... */
        instruments?: string[];
      };
    }
  // Page setup (SIB2-287): millimetres, null clears a field.
  | { type: 'page.set'; payload: Partial<Record<'marginTop' | 'marginRight' | 'marginBottom' | 'marginLeft' | 'staffSize' | 'systemGap', number | null>> }
  | { type: 'note.set'; target: string; payload: NoteSetPayload }
  | { type: 'rest.add'; target: string; payload: RestAddPayload }
  | { type: 'note.rm'; target: string }
  // Re-home music between staves (SIB2-244): a note, chord or one pitch, or a bar range of one hand.
  | { type: 'note.move'; target: string; payload: { to: string } }
  | { type: 'hand.move'; payload: { from: string; to: string; first: number; last: number; below?: string; above?: string } }
  | { type: 'rest.rm'; target: string }
  // Copy and paste of ranges (SIB2-279): the clip is what `sbscore range copy` prints.
  | { type: 'range.paste'; target: string; payload: { clip: Clip } }
  | { type: 'range.clear'; payload: { staff: string; first: number; last: number; harmony?: boolean } }
  | { type: 'chord.set'; target: string; payload: ChordSetPayload }
  | { type: 'chord.rm'; target: string }
  | { type: 'text.set'; target: string; payload: { text: string; until?: string | null } }
  | { type: 'text.rm'; target: string }
  // Save and remove a part view (SIB2-314): an instrument and a bars-to-a-line of its own, by name.
  | { type: 'partview.set'; payload: { name: string; instrument?: string; barsPerSystem?: number | null } }
  | { type: 'partview.rm'; payload: { name: string } }
  // Move a chord or text direction by hand, in staff spaces (SIB2-313); 0, 0 puts it back.
  | { type: 'nudge.set'; target: string; payload: { object?: 'chord' | 'text'; dx: number; dy: number } }
  | { type: 'transpose'; payload: TransposePayload }
  | { type: 'section.set'; target: string; payload: SectionSetPayload }
  | { type: 'section.rm'; target: string }
  | { type: 'barline.set'; target: string; payload: BarlineSetPayload }
  | { type: 'ending.set'; target: string; payload: EndingSetPayload }
  | { type: 'ending.rm'; target: string }
  | { type: 'tuplet.set'; target: string; payload: { actual: number; normal: number; count?: number } }
  | { type: 'tuplet.rm'; target: string }
  | { type: 'break.set'; target: string; payload: { kind: 'after' | 'join' } }
  | { type: 'break.rm'; target: string }
  | { type: 'nav.set'; target: string; payload: { kind: NavKind } }
  | { type: 'nav.rm'; target: string; payload?: { kind?: NavKind } }
  | { type: 'fermata.set'; target: string }
  | { type: 'fermata.rm'; target: string }
  | { type: 'slur.set'; target: string; payload: { to: string; placement?: 'above' | 'below' } }
  | { type: 'slur.rm'; target: string }
  | { type: 'ottava.set'; target: string; payload: { to: string; shift: 'up' | 'down' } }
  | { type: 'ottava.rm'; target: string }
  | { type: 'dynamic.set'; target: string; payload: { value: Dynamic } }
  | { type: 'dynamic.rm'; target: string }
  | { type: 'hairpin.set'; target: string; payload: { to: string; shape: 'crescendo' | 'diminuendo' } }
  | { type: 'hairpin.rm'; target: string }
  | { type: 'lyric.set'; target: string; payload: { text: string; verse?: number; extend?: boolean } }
  | { type: 'lyric.rm'; target: string; payload?: { verse?: number } }
  | { type: 'lyrics.set'; payload: { staff?: string; voice?: number; first: number; last: number; text: string; verse?: number } }
  | { type: 'grace.add'; target: string; payload: { pitch: string; value: 8 | 16 | 32; slashed: boolean } }
  | { type: 'grace.rm'; target: string }
  | { type: 'meta.set'; payload: MetaSetPayload }
  | { type: 'bar.add'; target?: string }
  | { type: 'bar.rm'; target: string }
  // Notes and rests added by position (slice 5b); the address carries the staff and voice qualifier.
  | { type: 'note.add'; target: string; payload: { pitch: string; duration: Duration; tie?: 'start' | 'stop' | 'both' } }
  // Parts, staves and voices (ADR-0041 slice 2). A removal that holds notation is refused without `force`.
  | { type: 'part.add'; payload: { name?: string; clef?: Clef; staffType?: StaffType } }
  | { type: 'part.rm'; target: string; payload?: { force: true } }
  | { type: 'staff.add'; target?: string; payload?: { type?: StaffType; clef?: Clef } }
  | { type: 'staff.rm'; target: string; payload?: { force: true } }
  | { type: 'voice.add'; target?: string }
  | { type: 'voice.rm'; target: string; payload?: { force: true } }
  | { type: 'clef.set'; target: string; payload: { clef: Clef | null } }
  | { type: 'instrument.set'; target?: string; payload: { name?: string; instrument?: number | null; transposition?: number } };

export interface Batch {
  operations: readonly Operation[];
  expectedVersion: number;
}

/**
 * `POST /v1/scores/:id/ops`. The response body (`ApplyResult`) is deliberately not read for its
 * content — same reasoning as the SSE event payload (`changed[]` names ids, never values) — so
 * the caller's job after this resolves is to re-`getScore`, never to trust what came back here.
 */
export async function submitOps(id: Id, batch: Batch): Promise<void> {
  await postJson(`${V1}/scores/${encodeURIComponent(id)}/ops`, batch);
}

/**
 * The result of an undo or a redo (V8a, ADR-0003). Unlike an edit, the caller does read one field
 * of the response — `moved` — so ctrl-Z at the undo floor is a quiet no-op rather than an apparent
 * failure. Everything else the caller learns by re-`getScore`, the same discipline as `submitOps`:
 * the version and `moved` are enough to decide whether to repaint, never the content.
 */
export interface MoveResult {
  version: number;
  moved: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * `POST /v1/scores/:id/undo` and `…/redo`. Both carry `expectedVersion` for the same reason an edit
 * does (ADR-0003): an undo reverts the version the reader is looking at, and a stale one is a 409 it
 * recovers from by reloading — exactly the path `runOps` takes.
 */
export async function undoScore(id: Id, expectedVersion: number): Promise<MoveResult> {
  return await postJson<MoveResult>(`${V1}/scores/${encodeURIComponent(id)}/undo`, { expectedVersion });
}

export async function redoScore(id: Id, expectedVersion: number): Promise<MoveResult> {
  return await postJson<MoveResult>(`${V1}/scores/${encodeURIComponent(id)}/redo`, { expectedVersion });
}

/**
 * `POST /v1/scores/:id/group` (SIB2-282, the ADR-0003 amendment): fold the last `count` batches into one undoable unit,
 * so a burst of note-input keystrokes undoes in one ctrl-Z. `expectedVersion` is the version after the last of them: the
 * server refuses (409) if anything else landed since, which is what keeps another writer's edit out of the group.
 */
export async function groupScore(id: Id, count: number, expectedVersion: number): Promise<MoveResult> {
  return await postJson<MoveResult>(`${V1}/scores/${encodeURIComponent(id)}/group`, { count, expectedVersion });
}

/**
 * The instrument a part is written for (V6e, ADR-0016). Declared here as the **wire** value the
 * export route accepts, for the same reason `ScoreListing` is: `@sibei/api` owns the real
 * `PART_INSTRUMENTS`, and a browser bundle may not resolve that package (`tests/arch`). A name this
 * list carries that the server does not is a 422, the same no-fallback bargain the paper and face
 * make.
 */
export type ExportInstrument =
  | 'concert'
  | 'bb-trumpet'
  | 'bb-tenor'
  | 'eb-alto'
  | 'eb-bari'
  | 'f-horn';

export interface InstrumentOption {
  value: ExportInstrument;
  label: string;
  /** The written transposition, for the reader who does not carry the intervals in their head. */
  hint: string;
}

/** `concert` first — the identity, and the default. The five transposing parts follow (ADR-0016). */
export const INSTRUMENTS: readonly InstrumentOption[] = [
  { value: 'concert', label: 'Concert score', hint: 'as stored' },
  { value: 'bb-trumpet', label: 'B♭ Trumpet', hint: 'written a major 2nd up' },
  { value: 'bb-tenor', label: 'B♭ Tenor', hint: 'written a major 9th up' },
  { value: 'eb-alto', label: 'E♭ Alto', hint: 'written a major 6th up' },
  { value: 'eb-bari', label: 'E♭ Bari', hint: 'written a major 13th up' },
  { value: 'f-horn', label: 'F Horn', hint: 'written a perfect 5th up' },
];

/**
 * The export format (V8e). The **wire** values the export route accepts — `@sibei/api` owns
 * `EXPORT_FORMATS`, and this bundle may not resolve it (`tests/arch`), so it is restated here the
 * way `ExportInstrument` is. An unknown value is a 422, the same no-fallback bargain paper makes.
 * MusicXML is a codec at the edges (ADR-0004), not a render, so it ignores paper and face.
 */
export type ExportFormat = 'pdf' | 'musicxml' | 'svg' | 'midi';

export interface FormatOption {
  value: ExportFormat;
  label: string;
}

/** `pdf` first — the default, and what the sheet on screen is. */
export const FORMATS: readonly FormatOption[] = [
  { value: 'pdf', label: 'PDF' },
  { value: 'musicxml', label: 'MusicXML' },
  { value: 'svg', label: 'SVG' },
  { value: 'midi', label: 'MIDI' },
];

export interface ExportChoice {
  format: ExportFormat;
  paper: Paper;
  font: MusicFontName;
  instrument: ExportInstrument;
  /** A saved part view by name (SIB2-314): it carries its own instrument, so the instrument is left off the query. */
  view?: string;
  /** Page numbers on the PDF (SIB2-171); absent or null is none, and then nothing goes on the query. */
  pageNumbers?: PageNumberSettings | null;
  /** Bar numbers on the PDF (SIB2-191); absent or true puts nothing on the query (the default is yes). */
  barNumbers?: boolean;
  /** Fill the last page with empty staves (SIB2-181); absent or false puts nothing on the query. */
  blankStaves?: boolean;
  /** Each transposing part at its own written pitch (SIB2-239); absent or false puts nothing on the query. */
  written?: boolean;
  /** Which page an SVG is (SIB2-277, the CLI's `export --svg` one file per page); only sent for `svg`, from 1. */
  page?: number;
}

/** The page-number choices as the query the server reads — empty when there are none, like the CLI sends it. */
function pageNumberQuery(numbers: PageNumberSettings | null | undefined): string {
  if (!numbers) return '';
  const first = numbers.first ? '' : '&pagenumberfirst=no';
  return `&pagenumbers=${numbers.position}&pagenumberformat=${numbers.format}${first}`;
}

function barNumbersQuery(on: boolean | undefined): string {
  return on === false ? '&barnumbers=no' : '';
}

function writtenQuery(on: boolean | undefined): string {
  return on === true ? '&written=yes' : '';
}

function pageQuery(choice: ExportChoice): string {
  return choice.format === 'svg' ? `&page=${String(choice.page ?? 1)}` : '';
}

function blankStavesQuery(on: boolean | undefined): string {
  return on === true ? '&blankstaves=yes' : '';
}

/** The instrument goes on the query only when it is not the default, the way the CLI sends it. */
function instrumentQuery(instrument: ExportInstrument): string {
  return instrument === 'concert' ? '' : `&instrument=${instrument}`;
}

/** A saved part view replaces the instrument on the query (SIB2-314). */
function partQuery(choice: ExportChoice): string {
  return choice.view === undefined ? instrumentQuery(choice.instrument) : `&view=${encodeURIComponent(choice.view)}`;
}

/**
 * The export route for a chart, with the reader's current choices in it.
 *
 * The face and the paper are render-time arguments (ADR-0030, Q38) and the server puts them in
 * the cache key, so the same switches drive the sheet on screen and the bytes that come back from
 * here. The instrument is a third such argument (ADR-0016): a part is a render-time view, so it
 * belongs beside them and not on a write. That is the point of showing this string in the rail:
 * the page you are looking at and the file you are about to download are one choice, not two.
 */
export function exportUrl(id: Id, choice: ExportChoice): string {
  const base = new URLSearchParams({ format: choice.format, paper: choice.paper, font: choice.font });
  return `${V1}/scores/${encodeURIComponent(id)}/export?${base.toString()}${partQuery(choice)}${pageNumberQuery(choice.pageNumbers)}${blankStavesQuery(choice.blankStaves)}${writtenQuery(choice.written)}${barNumbersQuery(choice.barNumbers)}${pageQuery(choice)}`;
}

/** The route without an id, which is what the rail prints. A concrete id wraps the column. */
export function exportRoute(choice: ExportChoice): { path: string; query: string } {
  return {
    path: `GET ${V1}/scores/:id/export`,
    query: `?format=${choice.format}&paper=${choice.paper}&font=${choice.font}${partQuery(choice)}${pageNumberQuery(choice.pageNumbers)}${blankStavesQuery(choice.blankStaves)}${writtenQuery(choice.written)}${barNumbersQuery(choice.barNumbers)}${pageQuery(choice)}`,
  };
}

/**
 * The supported lists, **derived from the packages that own them** rather than restated — the
 * same rule the export route follows for the values it will accept. A face or a paper added
 * downstream shows up as a switch here without anyone remembering to add one.
 */
export const PAPERS = Object.keys(PAPER_SIZES) as readonly Paper[];
export const FONTS = MUSIC_FONT_NAMES;
export const NUMBER_POSITIONS = PAGE_NUMBER_POSITIONS;
export const NUMBER_FORMATS = PAGE_NUMBER_FORMATS;

async function getJson<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { headers: { accept: 'application/json' } });
  } catch (cause) {
    throw new OfflineError(cause);
  }

  if (!response.ok) throw await failureFrom(response);
  return (await response.json()) as T;
}

/** A request with no request or response body worth parsing — DELETE (V8c), which answers 204. */
async function sendNoBody(method: string, path: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(path, { method, headers: { accept: 'application/json' } });
  } catch (cause) {
    throw new OfflineError(cause);
  }
  if (!response.ok) throw await failureFrom(response);
}

/** A request with a JSON body whose answer has none — the device approval, which answers 204. */
async function sendBody(method: string, path: string, body: unknown): Promise<void> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (cause) {
    throw new OfflineError(cause);
  }
  if (!response.ok) throw await failureFrom(response);
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (cause) {
    throw new OfflineError(cause);
  }

  if (!response.ok) throw await failureFrom(response);
  return (await response.json()) as T;
}

/**
 * An `ApiError` when the API answered, an `OfflineError` when something else did.
 *
 * The distinction is worth this much care because it is the first thing a reader needs and the
 * easiest thing to get backwards. Stopping the server does **not** produce a network error here:
 * requests go through the dev server's proxy (see `vite.config.ts`), and a proxy with nothing to
 * proxy to answers **500 with an empty body**. Reported as "the server refused that" it would be
 * the wrong sentence next to the wrong command — the same class of failure as the export route
 * quietly substituting A4 for a paper it does not know.
 *
 * The rule is structural rather than a status list: every error the API emits carries
 * `{error: {kind, message, detail}}` (ADR-0008), so a 5xx *without* that envelope did not come
 * from the API. A 4xx is left alone, because those are answers.
 */
interface ErrorBody {
  error?: { kind?: string; message?: string; detail?: unknown; currentVersion?: number };
}

async function failureFrom(response: Response): Promise<ApiError | OfflineError> {
  let body: ErrorBody | null = null;
  try {
    body = (await response.json()) as ErrorBody;
  } catch {
    body = null;
  }

  if (response.status === 401) for (const listener of sessionEnded) listener();

  const envelope = body?.error;
  if (envelope === undefined) {
    if (response.status >= 500) return new OfflineError(`status ${response.status}`);
    return new ApiError(response.status, 'unknown', `the server answered ${response.status}`, null);
  }

  return new ApiError(
    response.status,
    envelope.kind ?? 'unknown',
    envelope.message ?? `the server answered ${response.status}`,
    envelope.detail,
    envelope.currentVersion,
  );
}
