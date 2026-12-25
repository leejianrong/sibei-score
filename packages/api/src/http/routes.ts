import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Id } from '@sibei/model';
import {
  EXPORT_FONTS,
  EXPORT_FORMATS,
  EXPORT_INSTRUMENTS,
  EXPORT_PAGE_NUMBER_FORMATS,
  EXPORT_PAGE_NUMBER_POSITIONS,
  EXPORT_PAPERS,
  parseExportBarNumbers,
  parseExportBlankStaves,
  parseExportWritten,
  parseExportFont,
  parseExportPage,
  parseExportFormat,
  parseExportInstrument,
  parseExportPageNumberFirst,
  parseExportPageNumberFormat,
  parseExportPageNumberPosition,
  parseExportPaper,
} from '../export/export.js';
import type { Artefact, Exporter } from '../export/export.js';
import { MUSICXML_SOURCE, validateMusicXmlUpload } from '../imports/musicxml.js';
import { MAX_SPLIT_POINT, MIN_SPLIT_POINT, isNoteEventsEngine, validSplitPoint, validateNoteEventsUpload } from '../imports/note-events.js';
import { multipartBoundary, parseMultipartImages, validateUpload } from '../imports/upload.js';
import type { UploadRejection } from '../imports/upload.js';
import type { AudioService } from '../audio/service.js';
import type { Applier } from '../ops/applier.js';
import type { Batch, Operation } from '../ops/operations.js';
import type { ImportJob, JobId, JobReader } from '../store/jobs.js';
import type { Owner, ScoreLibrary, ScoreReader } from '../store/repository.js';
import { audioRoute } from './audio-routes.js';
import type { EventStreams } from './event-stream.js';
import type { JobStreams } from './job-stream.js';
import { problem } from './problems.js';
import type { Problem } from './problems.js';
import { serveStaticAsset } from './static.js';
import type { AssetSource } from './static.js';

/**
 * The routes.
 *
 * **This file cannot write to a score.** It is handed a `ScoreReader` and a `ScoreLibrary` and
 * nothing else, so the only way a document changes from here is through the applier — which is
 * ADR-0003's single write path, made a fact of the wiring rather than a rule to remember. The
 * composition happens in `server.ts`; keeping it out of here is the point of the split.
 *
 * `/v1/` from the first commit (ADR-0022). Breaking changes are permitted inside v1 until the
 * hosted transition, at which point v1 freezes and becomes additive-only.
 */

export interface RouteContext {
  reader: ScoreReader;
  library: ScoreLibrary;
  applier: Applier;
  /** Reads a score and renders it. A read, and one that holds no writer (V3, Q81). */
  exporter: Exporter;
  /**
   * Subscribing to a score's changes, and nothing else. The narrowing again (V4a): `server.ts`
   * holds the whole change bus, and what arrives here can only *hear* a change — announcing one is
   * a capability that belongs beside making one, which is to say not in this file.
   */
  events: EventStreams;
  owner: Owner;
  /**
   * The OMR import pipeline (V10), or absent when this server was built without one. The routes get
   * a *service*, not the job store and the runner directly: submitting stores the upload and enqueues
   * a job, and it holds no `ScoreWriter` — the same narrowing every other capability here gets. A
   * failed import commits nothing (ADR-0003, Q80), so nothing this can do writes a score.
   */
  imports?: ImportService;
  /** The audio-job service (SIB2-137). Always present: audio jobs need no worker to be accepted. */
  audio?: AudioService;
  /**
   * The built browser UI, served for any GET that no `/v1/` route claimed (V8g). Absent in
   * development, where Vite serves the app; present in a shipped container. A path outside `/v1/`
   * can only ever reach a file, never an API surface, because this is tried *after* every route.
   */
  assets?: AssetSource;
}

/**
 * The import capability handed to the routes. `available` is whether a worker was configured: the
 * job store, the listing and the streams exist regardless (you can always inspect past imports), but
 * *submitting* one needs a worker to run it, so `POST /v1/imports` is a 503 when there is none. When
 * a worker *is* configured but its container is down, a submit still succeeds and the job fails with
 * a diagnostic — that is the Q80 path, and it is the runner's to record, not this boundary's to
 * pre-empt.
 */
export interface ImportService {
  available: boolean;
  /**
   * Whether this service takes photos at all (SIB2-201). `false` is a deliberate configuration, not a
   * missing worker: a hosted deployment before photo import ships answers every image import, re-parse
   * and image retry with a non-retryable `photo-import-unavailable`, while NoteEvents and audio carry on.
   */
  photoImport: boolean;
  /**
   * Store the (already validated) page images — one, or several in page order (Q26) — and enqueue one
   * job for them, returning the queued job.
   */
  submit(owner: Owner, images: Buffer[]): Promise<ImportJob>;
  /**
   * Store an already-validated NoteEvents document (ADR-0040) and enqueue a job for it. Needs no OMR
   * worker, so it works whether or not `available` — the runner maps it with a pure function.
   */
  submitNoteEvents(owner: Owner, document: Buffer, options?: { splitPoint?: number }): Promise<ImportJob>;
  /** Store an already-validated MusicXML document (SIB2-152, plain XML: an `.mxl` is unpacked at the boundary) and enqueue a job. */
  submitMusicXml(owner: Owner, xml: Buffer): Promise<ImportJob>;
  /** Requeue a failed job for a retry (Q80), or `null` if it is missing, not this owner's, or not failed. */
  retry(owner: Owner, id: JobId): Promise<ImportJob | null>;
  /**
   * Re-run OMR on a score's retained source images (V14e), producing a **new** draft job over the same
   * blob keys — no re-upload — that the runner maps and lands through `Applier.import` exactly as a
   * normal import does (so re-parse is not a second write path, ADR-0003). `options.engine` is the
   * engine the user chose (heuristic on a small host, oemer where RAM allows); omitted, the worker
   * keeps its default. `null` when the score has no import behind it (hand-authored or duplicated) and
   * so no source to re-run — the route turns that into a clean 4xx, never a 500.
   */
  reparse(owner: Owner, scoreId: Id, options: { engine?: string; splitPoint?: number }): Promise<ImportJob | null>;
  /**
   * The retained source image at page `index` of a job — the scan V14's split-pane review shows beside
   * the recognised score and `sbscore reparse` re-runs (ADR-0019 keeps them permanently for exactly
   * this). `null` when the job is missing or not this owner's, or there is no page at that index. The
   * content-type is recovered from the bytes (`imageFormatOf`), never from a stored declaration —
   * reading the blob back is the same round-trip the runner takes to hand the worker an upload. Kept
   * behind the service, not a raw `BlobStore` on the routes, so this file still touches no infra
   * directly (ADR-0003's narrowing).
   */
  sourceImage(owner: Owner, id: JobId, index: number): Promise<SourceImage | null>;
  /**
   * The import provenance of a *score* (V14b) — the bridge the split-pane review starts from. The
   * browser opens a chart by `scoreId` and has to reach the scans that produced it (ADR-0019), which
   * are keyed by `jobId`; this reverses `ImportJob.scoreId` (through `JobReader.getByScoreId`) into
   * just what the review view needs to fetch each page — the owning job's id and how many pages it
   * has — and the browser then GETs `sourceImage` for each index. `null` when the score has no import
   * behind it: a hand-authored, duplicated, or unknown score simply has no source, which is not an
   * error (the score view asks this of *every* chart, so it must answer emptily rather than fail).
   * Owner-scoped like every other import read, and a plain read — no blob round-trip, only a job
   * lookup (asynchronous, like every store read since V18).
   */
  source(owner: Owner, scoreId: Id): Promise<SourceProvenance | null>;
  /** Reads over the job store: list (summaries) and get (full, with the recognised objects). */
  reader: JobReader;
  /** The SSE progress streams. Subscribe-only from here, like the score event streams. */
  streams: JobStreams;
}

/** A retained source image on its way out: the bytes and the content-type derived from them. */
export interface SourceImage {
  bytes: Buffer;
  contentType: string;
}

/** A score's import provenance: the job that produced it and how many source pages it retained (V14b). */
export interface SourceProvenance {
  jobId: JobId;
  imageCount: number;
  /** Present for a NoteEvents draft (SIB2-244), which has no scan but can be split again at another point. */
  kind?: 'note-events';
}

/** A body larger than this is refused unread. An op batch is kilobytes (ADR-0029: real caps). */
export const MAX_BODY_BYTES = 1_000_000;

const SCORES = '/v1/scores';
const IMPORTS = '/v1/imports';

/**
 * The engines a re-parse may ask for (V14e). This restates the worker's own `ENGINE_NAMES`
 * (`worker/sibei_omr/engines/__init__.py`) so the surfaces can offer a selector and a bad choice is a
 * clean 422 here rather than a whole job failing at the worker with a diagnostic. It is deliberately
 * the *only* place the API names an engine: nothing downstream interprets the value (ADR-0005 keeps
 * which engine ran invisible to the model and both surfaces), so this is a selection-UX list, not
 * knowledge of what an engine *does*. If the worker gains an engine, this list gains its name.
 */
export const REPARSE_ENGINES = ['oemer', 'heuristic'] as const;

/**
 * The cap on an uploaded image, at the transport. Larger than an op batch's 1 MB because an image is
 * the one thing that is legitimately big (ADR-0018: printed raster). `validateUpload` re-checks the
 * size as content — the two agree — but this one refuses the bytes *unread* so a hostile stream is
 * not buffered whole before being rejected, the same stance `readJsonBody` takes.
 */
const MAX_UPLOAD_BODY_BYTES = 25_000_000;

export async function route(
  request: IncomingMessage,
  response: ServerResponse,
  context: RouteContext,
): Promise<number> {
  const method = (request.method ?? 'GET').toUpperCase();
  const path = pathOf(request);

  if (path === '/v1/health') {
    if (method !== 'GET') return methodNotAllowed(response, ['GET']);
    // "You cannot call it shipped if you cannot see it running." Nothing about the host in it —
    // no store path, no port, no versions of anything installed (ADR-0029).
    return sendJson(response, 200, { status: 'ok', api: 'v1' });
  }

  if (path === SCORES) {
    if (method === 'GET') return sendJson(response, 200, { scores: await context.reader.list(context.owner) });
    if (method === 'POST') {
      const body = await readJsonBody(request, response);
      if (body === MALFORMED) return 400;
      // A create is a batch whose first operation is score.create, so it goes down the one write
      // path like everything else rather than beside it (ADR-0003).
      const result = await context.applier.apply(context.owner, null, batchFrom(body));
      response.setHeader('location', `${SCORES}/${encodeURIComponent(result.scoreId)}`);
      return sendJson(response, 201, result);
    }
    return methodNotAllowed(response, ['GET', 'POST']);
  }

  const scoreId = match(path, /^\/v1\/scores\/([^/]+)$/);
  if (scoreId !== null) {
    if (method === 'GET') {
      const record = await context.reader.get(context.owner, scoreId);
      if (record === null) return send(response, noSuchScore(scoreId));
      return sendJson(response, 200, {
        score: record.score,
        version: record.version,
        updatedAt: record.updatedAt,
      });
    }
    if (method === 'DELETE') {
      // Not an operation, and cannot be: it destroys the log an entry would live in (ADR-0003).
      if (!(await context.library.delete(context.owner, scoreId))) return send(response, noSuchScore(scoreId));
      response.writeHead(204).end();
      return 204;
    }
    return methodNotAllowed(response, ['GET', 'DELETE']);
  }

  const exportFor = match(path, /^\/v1\/scores\/([^/]+)\/export$/);
  if (exportFor !== null) {
    if (method !== 'GET') return methodNotAllowed(response, ['GET']);
    return await exportScore(request, response, context, exportFor);
  }

  // The import provenance of a score (V14b): where the split-pane review reaches the retained scans
  // from. A read that always answers 200 — a chart with no import behind it has an empty source, not
  // a 404, because the score view asks this of every chart and a scan-less answer must not error it.
  const sourceFor = match(path, /^\/v1\/scores\/([^/]+)\/source$/);
  if (sourceFor !== null) {
    if (method !== 'GET') return methodNotAllowed(response, ['GET']);
    return await sourceOfScore(response, context, sourceFor);
  }

  const eventsFor = match(path, /^\/v1\/scores\/([^/]+)\/events$/);
  if (eventsFor !== null) {
    if (method !== 'GET') return methodNotAllowed(response, ['GET']);
    return await openEventStream(request, response, context, eventsFor);
  }

  const opsFor = match(path, /^\/v1\/scores\/([^/]+)\/ops$/);
  if (opsFor !== null) {
    if (method !== 'POST') return methodNotAllowed(response, ['POST']);
    const body = await readJsonBody(request, response);
    if (body === MALFORMED) return 400;
    return sendJson(response, 200, await context.applier.apply(context.owner, opsFor, batchFrom(body)));
  }

  // Undo and redo (V8a, ADR-0003). Their own routes rather than operations in an `/ops` batch,
  // because they are not content edits: they act on the *log*, and only the applier can read it.
  // Each carries `expectedVersion` like a write — the applier refuses one without it — so a client
  // cannot undo on top of an edit it never saw. The move is idempotent at the ends: undoing at the
  // first operation and redoing past the head come back 200 with `moved: false`, never an error.
  const undoFor = match(path, /^\/v1\/scores\/([^/]+)\/undo$/);
  if (undoFor !== null) {
    if (method !== 'POST') return methodNotAllowed(response, ['POST']);
    const body = await readJsonBody(request, response);
    if (body === MALFORMED) return 400;
    return sendJson(response, 200, await context.applier.undo(context.owner, undoFor, expectedVersionFrom(body)));
  }

  const redoFor = match(path, /^\/v1\/scores\/([^/]+)\/redo$/);
  if (redoFor !== null) {
    if (method !== 'POST') return methodNotAllowed(response, ['POST']);
    const body = await readJsonBody(request, response);
    if (body === MALFORMED) return 400;
    return sendJson(response, 200, await context.applier.redo(context.owner, redoFor, expectedVersionFrom(body)));
  }

  // Duplicate (V8c). A library-lifecycle call that *creates* a score, so it goes through the applier
  // (the only writer) rather than beside it — unlike delete, which destroys and cannot be an op. The
  // new id is minted from the source when the body names none; a 201 with a Location like a create.
  // Group (SIB2-282, the ADR-0003 amendment): fold the last `count` batches into one undoable unit, so a burst of
  // keystrokes undoes in one step. Same shape as undo: it acts on the log, and carries `expectedVersion`.
  const groupFor = match(path, /^\/v1\/scores\/([^/]+)\/group$/);
  if (groupFor !== null) {
    if (method !== 'POST') return methodNotAllowed(response, ['POST']);
    const body = await readJsonBody(request, response);
    if (body === MALFORMED) return 400;
    const count = (body as { count?: unknown } | null)?.count;
    return sendJson(
      response,
      200,
      await context.applier.group(context.owner, groupFor, typeof count === 'number' ? count : undefined, expectedVersionFrom(body)),
    );
  }

  const duplicateFor = match(path, /^\/v1\/scores\/([^/]+)\/duplicate$/);
  if (duplicateFor !== null) {
    if (method !== 'POST') return methodNotAllowed(response, ['POST']);
    const body = await readJsonBody(request, response);
    if (body === MALFORMED) return 400;
    const result = await context.applier.duplicate(context.owner, duplicateFor, newIdFrom(body));
    response.setHeader('location', `${SCORES}/${encodeURIComponent(result.scoreId)}`);
    return sendJson(response, 201, result);
  }

  // Re-parse (V14e): re-run OMR on a score's retained source images into a *new* draft. A
  // `/v1/scores/:id/…` action like duplicate — it *creates* a score (through a fresh import job), so
  // it is state-changing and behind the same Origin check every POST here gets (ADR-0029, applied
  // before routing). It reuses the existing blob keys, so nothing is re-uploaded.
  const reparseFor = match(path, /^\/v1\/scores\/([^/]+)\/reparse$/);
  if (reparseFor !== null) {
    if (method !== 'POST') return methodNotAllowed(response, ['POST']);
    const body = await readJsonBody(request, response);
    if (body === MALFORMED) return 400;
    return await reparseScore(response, context, reparseFor, body);
  }

  // The OMR import pipeline (V10). Submit a scan and it becomes a job the client polls or subscribes
  // to (ADR-0001); the raw recognised objects land on the job, and mapping them to a score is V11.
  if (path === IMPORTS) {
    if (method === 'GET') {
      if (context.imports === undefined) return send(response, noImportPipeline());
      return sendJson(response, 200, { jobs: await context.imports.reader.list(context.owner) });
    }
    if (method === 'POST') return await submitImport(request, response, context);
    return methodNotAllowed(response, ['GET', 'POST']);
  }

  const importEventsFor = match(path, /^\/v1\/imports\/([^/]+)\/events$/);
  if (importEventsFor !== null) {
    if (method !== 'GET') return methodNotAllowed(response, ['GET']);
    return await openImportStream(request, response, context, importEventsFor);
  }

  const importRetryFor = match(path, /^\/v1\/imports\/([^/]+)\/retry$/);
  if (importRetryFor !== null) {
    if (method !== 'POST') return methodNotAllowed(response, ['POST']);
    return await retryImport(response, context, importRetryFor);
  }

  // The retained source images of an import (V14a). Two captures — the job id and the page index — so
  // it is matched here rather than through `match` (which pulls a single group). Ahead of the
  // single-segment `/v1/imports/:id` below it, though the extra segments already keep them apart.
  const importImage = /^\/v1\/imports\/([^/]+)\/images\/([^/]+)$/.exec(path);
  if (importImage !== null) {
    if (method !== 'GET') return methodNotAllowed(response, ['GET']);
    return await serveImportImage(response, context, decodeURIComponent(importImage[1]!), importImage[2]!);
  }

  const importFor = match(path, /^\/v1\/imports\/([^/]+)$/);
  if (importFor !== null) {
    if (method !== 'GET') return methodNotAllowed(response, ['GET']);
    if (context.imports === undefined) return send(response, noImportPipeline());
    const job = await context.imports.reader.get(context.owner, importFor);
    if (job === null) return send(response, noSuchImport(importFor));
    return sendJson(response, 200, { job });
  }

  // Audio jobs (SIB2-137): declare an upload, confirm it, list, show, retry, delete. Owner-scoped, and
  // answerable with the audio worker stopped. The worker's own routes are a separate family.
  if (context.audio !== undefined && path.startsWith('/v1/audio/')) {
    const handled = await audioRoute(request, response, method, path, context.owner, context.audio);
    if (handled !== null) return handled;
  }

  // The built UI, last (V8g). Only a GET, and only once every `/v1/` route above has declined, so a
  // file can never shadow the API — `serveStaticAsset` also returns null for a path the bundle has
  // no asset for, which falls through to the same 404 as before. `/v1/` is never served from here:
  // an unknown `/v1/` path is an API miss and must read as one, not as a missing file.
  if (method === 'GET' && context.assets && !path.startsWith('/v1/')) {
    const served = serveStaticAsset(response, context.assets, path);
    if (served !== null) return served;
  }

  return send(response, problem(404, 'no-such-route', `nothing at ${path}`));
}

/**
 * `GET /v1/scores/:id/source` — a score's import provenance (V14b), the seam the split-pane review
 * starts from (ADR-0019). It answers `{ jobId, imageCount }` when the score came from an import and
 * `{ jobId: null, imageCount: 0 }` when it did not — always 200, never a 404. That the empty case is
 * a value and not an error is the point: the score view fetches this for *every* chart it opens, and
 * a hand-authored or duplicated chart legitimately has no scan behind it (a duplicate gets a fresh
 * log, not a job, ADR-0003/Q79). The browser reads `imageCount` and, for a source-bearing score,
 * GETs `…/imports/:jobId/images/:index` for each page. Owner-scoped through the `ImportService` like
 * every other import read; a server built without an OMR pipeline has no imports at all, so it too
 * answers the empty shape rather than a 503 — nothing it holds could carry a source.
 */
async function sourceOfScore(response: ServerResponse, context: RouteContext, scoreId: Id): Promise<number> {
  const provenance = (await context.imports?.source(context.owner, scoreId)) ?? null;
  return sendJson(
    response,
    200,
    provenance === null
      ? { jobId: null, imageCount: 0 }
      : { jobId: provenance.jobId, imageCount: provenance.imageCount, ...(provenance.kind === undefined ? {} : { kind: provenance.kind }) },
  );
}

/**
 * `GET /v1/scores/:id/events` — the change stream (V4a, SLICES.md V4 step 5).
 *
 * **Per score, not library-wide**, and that is the shape decision worth stating because `/v1/` goes
 * additive-only after the hosted transition (ADR-0022). Three reasons, in order of weight:
 *
 *  - It is what the demo needs: a browser with one chart open, repainting when `sibei note set`
 *    edits it. A library-wide stream would push every score's traffic at that client and leave it
 *    to filter — which is a per-score stream, paid for and then reimplemented in the client.
 *  - It fits the addressing the rest of the API already has. A score is a resource with an id, and
 *    this is that resource's events, so it 404s and it scopes to an owner for the same reasons and
 *    by the same code as `GET /v1/scores/:id` does.
 *  - Additivity runs one way. A library-wide stream can be added later beside this one; a firehose
 *    cannot be narrowed once something depends on it.
 *
 * A read, and one that cannot become anything else — this handler is on the same `ScoreReader` as
 * every other read, and the only thing it can do with the bus is subscribe.
 */
async function openEventStream(
  request: IncomingMessage,
  response: ServerResponse,
  context: RouteContext,
  scoreId: Id,
): Promise<number> {
  // The read serves two purposes and both are wanted: it 404s a score that is not there, rather
  // than opening a stream that could never carry anything, and it supplies the version the stream's
  // first frame announces. It also throws for a document this build cannot read (ADR-0028), which
  // is the right answer — a stream over a document we would refuse to serve is worth nothing.
  const record = await context.reader.get(context.owner, scoreId);
  if (record === null) return send(response, noSuchScore(scoreId));
  return context.events.open(request, response, context.owner, scoreId, record.version);
}

/**
 * `POST /v1/imports` — submit a scan for OMR (ADR-0001: a job, not a request).
 *
 * The upload boundary (ADR-0029): the raw bytes are read under a cap, then **decoded** to prove they
 * are a PNG or JPEG within the dimension caps — the format from content, never from the declared
 * `Content-Type`. A body that is not a decodable image is refused here, not three layers deep inside
 * oemer. What passes is stored and enqueued, and the queued job comes back with `202 Accepted`: the
 * work has not happened yet, and the client polls `GET …/:id` or subscribes to `…/:id/events`.
 */
async function submitImport(
  request: IncomingMessage,
  response: ServerResponse,
  context: RouteContext,
): Promise<number> {
  const declared = (request.headers['content-type'] ?? '').toLowerCase();
  const isNoteEvents = declared.startsWith('application/json');
  // MusicXML (SIB2-152): `application/xml`, `text/xml`, `application/vnd.recordare.musicxml[+xml]`, or a zip (`.mxl`).
  const isMusicXml = /^(application\/(xml|zip|x-zip-compressed|vnd\.recordare\.musicxml)|text\/xml)/.test(declared) || declared.includes('+xml');
  const needsNoWorker = isNoteEvents || isMusicXml;
  // A multipart body is images (a scan) or several NoteEvents stems (SIB2-147); which is only known once it is read.
  const boundary = multipartBoundary(request.headers['content-type'] ?? undefined);
  const photoGate = (): Problem | null => {
    if (context.imports !== undefined && !context.imports.photoImport) return photoImportUnavailable();
    if (context.imports === undefined || !context.imports.available) return noImportPipeline();
    return null;
  };
  if (context.imports === undefined) return send(response, noImportPipeline());
  if (!needsNoWorker && boundary === null) {
    const refused = photoGate();
    if (refused !== null) return send(response, refused);
  }

  const bytes = await readRawBody(request, response);
  if (bytes === TOO_LARGE) return 413;

  if (isMusicXml) {
    const check = validateMusicXmlUpload(bytes);
    if (!check.ok) return send(response, badMusicXml(check.reason, check.message));
    const job = await context.imports.submitMusicXml(context.owner, check.xml);
    response.setHeader('location', `${IMPORTS}/${encodeURIComponent(job.id)}`);
    return sendJson(response, 202, { job });
  }

  // Several NoteEvents files as a multipart upload: every part is JSON, so it is a set of stems, not pages.
  const jsonParts = boundary === null ? null : parseMultipartImages(bytes, boundary);
  const stemsUpload = jsonParts !== null && jsonParts.length > 0 && jsonParts.every((part) => /^\s*[[{]/.test(part.subarray(0, 64).toString('utf8')));
  if (isNoteEvents || stemsUpload) {
    const body = stemsUpload ? stemsBody(jsonParts!) : bytes;
    const check = validateNoteEventsUpload(body);
    if (!check.ok) return send(response, badNoteEvents(check.reason, check.message, check.problems));
    // A piano file's hand split pivots on `?splitPoint=` (SIB2-244), kept on the job.
    const splitPoint = validSplitPoint(new URL(request.url ?? '/', 'http://localhost').searchParams.get('splitPoint'));
    if (splitPoint === null) return send(response, badSplitPoint());
    const job = await context.imports.submitNoteEvents(context.owner, check.bytes, splitPoint === undefined ? {} : { splitPoint });
    response.setHeader('location', `${IMPORTS}/${encodeURIComponent(job.id)}`);
    return sendJson(response, 202, { job });
  }

  // Several pages in one `multipart/form-data` upload (Q26), or a single raw image body (the V10
  // shape, still accepted). Either way every page is validated by *decoding* it (ADR-0029) before a
  // job is enqueued: one bad page refuses the whole import rather than failing halfway through it.
  const refused = photoGate();
  if (refused !== null) return send(response, refused);
  const images = boundary === null ? [bytes] : parseMultipartImages(bytes, boundary);
  if (images.length === 0) return send(response, badUpload('empty', 'the upload contained no image'));
  for (const [index, image] of images.entries()) {
    const check = validateUpload(image, { maxBytes: MAX_UPLOAD_BODY_BYTES });
    if (!check.ok) {
      const where = images.length === 1 ? '' : ` (page ${index + 1})`;
      return send(response, badUpload(check.reason, `${check.message}${where}`));
    }
  }

  const job = await context.imports.submit(context.owner, images);
  response.setHeader('location', `${IMPORTS}/${encodeURIComponent(job.id)}`);
  // 202, not 201: the resource exists but its result does not yet — recognition runs in the
  // background. The Location points at the job to poll, not at a finished artefact.
  return sendJson(response, 202, { job });
}

/** The parts of a multipart upload of NoteEvents files as one JSON array body, which is what a set of stems is. */
function stemsBody(parts: readonly Buffer[]): Buffer {
  return Buffer.from(`[${parts.map((part) => part.toString('utf8').trim()).join(',')}]`);
}

/**
 * `POST /v1/scores/:id/reparse` — re-run OMR on a score's retained source images into a new draft
 * (V14e, ADR-0019). It produces a **new** score, never an in-place replacement: the original document
 * and any human corrections survive, and it reuses the same server-only `Applier.import` a normal
 * import does (through the runner), so it is not a second write path (ADR-0003/0008).
 *
 * The optional `{ engine }` in the JSON body lets the caller pick a recogniser (heuristic on a small
 * host, oemer where RAM allows); an unknown engine is a 422 carrying the list, the same no-fallback
 * bargain export makes. Like a submit it needs a worker to run the job — a server built without one is
 * a 503. A score with no import behind it has no scan to re-run, which is a clean 422, not a 500. On
 * success it answers 202 with the queued job and a Location pointing at it, exactly as submit does, so
 * the same poll/subscribe path follows the new draft.
 */
async function reparseScore(
  response: ServerResponse,
  context: RouteContext,
  scoreId: Id,
  body: unknown,
): Promise<number> {
  // A re-split of a NoteEvents draft (SIB2-244) names a `splitPoint` and needs no worker; a re-parse of a scan does.
  const splitPoint = validSplitPoint((body as { splitPoint?: unknown } | null)?.splitPoint);
  if (splitPoint === null) return send(response, badSplitPoint());
  if (splitPoint === undefined) {
    if (context.imports !== undefined && !context.imports.photoImport) {
      return send(response, photoImportUnavailable());
    }
    if (context.imports === undefined || !context.imports.available) {
      return send(response, noImportPipeline());
    }
  } else if (context.imports === undefined) {
    return send(response, noImportPipeline());
  }

  const engine = engineFrom(body);
  if (engine === UNKNOWN_ENGINE) {
    const requested = rawEngine(body);
    // The same shape `unsupported` gives an export value — a 422 whose `unsupported-*` kind maps to the
    // CLI's validation exit, carrying the list a client branches on (ADR-0008) — but its own wording,
    // since this is a recognition engine, not an export parameter.
    return send(
      response,
      problem(
        422,
        'unsupported-engine',
        `${JSON.stringify(requested ?? '')} is not a recognition engine this build knows; try ${REPARSE_ENGINES.join(' or ')}`,
        { detail: { kind: 'unsupported-engine', requested, supported: [...REPARSE_ENGINES] } },
      ),
    );
  }

  const job = await context.imports.reparse(context.owner, scoreId, {
    ...(engine === undefined ? {} : { engine }),
    ...(splitPoint === undefined ? {} : { splitPoint }),
  });
  if (job === null) {
    // No import behind this score — a hand-authored or duplicated chart has no scan to re-run. A 422
    // (readable request, nothing to act on), never a 500, and its `detail` lets a client branch (ADR-0008).
    return send(
      response,
      problem(
        422,
        'no-source-to-reparse',
        `score ${JSON.stringify(scoreId)} was not imported from a scan, so there is nothing to re-parse`,
        { detail: { kind: 'no-source-to-reparse' } },
      ),
    );
  }
  response.setHeader('location', `${IMPORTS}/${encodeURIComponent(job.id)}`);
  return sendJson(response, 202, { job });
}

/** A `splitPoint` that is not a MIDI pitch in the piano's range: a 422 of the NoteEvents family, so the CLI's exit code is the same. */
function badSplitPoint(): Problem {
  return problem(422, 'invalid-note-events', `splitPoint is a MIDI pitch from ${MIN_SPLIT_POINT} to ${MAX_SPLIT_POINT} (60 is middle C)`, {
    detail: { kind: 'invalid-note-events', problems: ['splitPoint is out of range'] },
  });
}

/** Sentinel: the body named an engine, but not one this build knows (a 422, not the worker's error). */
const UNKNOWN_ENGINE = Symbol('unknown-engine');

/** The raw `engine` field of a reparse body, for the 422 message; `null` when it was not a string. */
function rawEngine(body: unknown): string | null {
  const value = (body as { engine?: unknown } | null)?.engine;
  return typeof value === 'string' ? value : null;
}

/**
 * The engine a reparse body asks for: `undefined` when none was named (the worker's default),
 * a known name when it is one of {@link REPARSE_ENGINES}, or {@link UNKNOWN_ENGINE} when a string
 * that is not. A non-string engine field is treated as absent — the same leniency `newIdFrom` shows.
 */
function engineFrom(body: unknown): string | undefined | typeof UNKNOWN_ENGINE {
  const value = (body as { engine?: unknown } | null)?.engine;
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') return undefined;
  return (REPARSE_ENGINES as readonly string[]).includes(value) ? value : UNKNOWN_ENGINE;
}

/**
 * `POST /v1/imports/:id/retry` — requeue a failed import (Q80). A retry is a user action, so it is
 * owner-scoped. A job that is not failed cannot be retried — a running or succeeded one is a 409
 * carrying its current status, the same "branch on data, not prose" shape an address miss has
 * (ADR-0008), so a client is told *why* rather than left to guess.
 */
async function retryImport(response: ServerResponse, context: RouteContext, id: JobId): Promise<number> {
  if (context.imports === undefined || !context.imports.available) {
    return send(response, noImportPipeline());
  }
  const existing = await context.imports.reader.get(context.owner, id);
  if (existing === null) return send(response, noSuchImport(id));
  if (!context.imports.photoImport && !isNoteEventsEngine(existing.engine) && existing.engine !== MUSICXML_SOURCE) {
    return send(response, photoImportUnavailable());
  }
  if (existing.status !== 'failed') {
    return send(
      response,
      problem(409, 'job-not-retryable', `import ${JSON.stringify(id)} is ${existing.status}, not failed`, {
        detail: { kind: 'job-not-retryable', status: existing.status },
      }),
    );
  }
  const job = await context.imports.retry(context.owner, id);
  // The read above passed, so a null here is a lost race (someone else moved it); re-report as a miss.
  if (job === null) return send(response, noSuchImport(id));
  return sendJson(response, 200, { job });
}

/**
 * `GET /v1/imports/:id/events` — the job's progress stream (ADR-0001's "subscribe"). The sibling of
 * the score event stream, and a read like it: a 404 for a job that is not there rather than a stream
 * that could never carry anything, and the job's current status seeds the first frame so opening the
 * connection is itself the catch-up.
 */
async function openImportStream(
  request: IncomingMessage,
  response: ServerResponse,
  context: RouteContext,
  id: JobId,
): Promise<number> {
  if (context.imports === undefined) return send(response, noImportPipeline());
  const job = await context.imports.reader.get(context.owner, id);
  if (job === null) return send(response, noSuchImport(id));
  return context.imports.streams.open(request, response, context.owner, id, job.status);
}

/**
 * `GET /v1/imports/:id/images/:index` — one retained source image of an import (V14a).
 *
 * The scan the split-pane review shows beside the recognised score and `sbscore reparse` re-runs,
 * kept permanently for exactly this (ADR-0019). A read, owner-scoped through the `ImportService`
 * (which resolves the job through the `JobReader`) like every other import read, and a GET — exempt
 * from the Origin check but not the Host check (ADR-0029). The bytes are streamed but **never
 * logged**: the request logger records method/path/status only, so the image never reaches a log.
 *
 * A miss — no such job, not this owner's, or no page at that index — is a 404 rather than leaking
 * which of those it was, the same shape a `GET /v1/imports/:id` miss has. Inspecting a past import
 * does not need a worker, so this is gated only on the pipeline existing at all, not on `available`
 * (a server built without a worker still 404s a real miss and serves what it stored, like the
 * listing route above).
 */
async function serveImportImage(
  response: ServerResponse,
  context: RouteContext,
  id: JobId,
  rawIndex: string,
): Promise<number> {
  if (context.imports === undefined) return send(response, noImportPipeline());
  const index = parseImageIndex(rawIndex);
  if (index === null) return send(response, noSuchImage(id, rawIndex));
  const image = await context.imports.sourceImage(context.owner, id, index);
  if (image === null) return send(response, noSuchImage(id, rawIndex));
  response.writeHead(200, {
    'content-type': image.contentType,
    'content-length': image.bytes.length,
    'x-content-type-options': 'nosniff',
  });
  response.end(image.bytes);
  return 200;
}

/** A page index from the path: a non-negative integer, or `null` for anything else (a 404). */
function parseImageIndex(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const index = Number(raw);
  return Number.isSafeInteger(index) ? index : null;
}

/**
 * `GET /v1/scores/:id/export?format=pdf&paper=a4&font=normal&instrument=concert` (ADR-0006, Q81).
 *
 * A read: the score comes through the `ScoreReader`, the bytes go through the `BlobStore`, and
 * nothing about it touches the score's `version`. Every parameter here is in the cache key, which
 * is the rule the query surface is allowed to grow by — **anything that changes the bytes is in
 * the key** — and an edit invalidates by bumping the version, so there is no invalidation call
 * for this handler to forget to make.
 *
 * Every parameter has a default and **none of them falls back silently**. A `paper=a5` answered
 * with an A4 page would be the same class of failure as an address snapping to the nearest note:
 * the caller gets the wrong thing and never finds out. So an unrecognised value is a 422 carrying
 * the list of what there is.
 */
async function exportScore(
  request: IncomingMessage,
  response: ServerResponse,
  context: RouteContext,
  scoreId: Id,
): Promise<number> {
  const query = queryOf(request);

  const format = parseExportFormat(query.get('format'));
  if (format === null) return send(response, unsupported('format', query.get('format'), EXPORT_FORMATS));

  const instrument = parseExportInstrument(query.get('instrument'));
  if (instrument === null) {
    return send(response, unsupported('instrument', query.get('instrument'), EXPORT_INSTRUMENTS));
  }

  const paper = parseExportPaper(query.get('paper'));
  if (paper === null) return send(response, unsupported('paper', query.get('paper'), EXPORT_PAPERS));

  const font = parseExportFont(query.get('font'));
  if (font === null) return send(response, unsupported('font', query.get('font'), EXPORT_FONTS));

  // Page numbers (SIB2-171): off unless a position is named. The format and the first-page choice only
  // matter with a position, but a bad value is a 422 either way — no silent fallback.
  const position = parseExportPageNumberPosition(query.get('pagenumbers'));
  if (position === undefined) {
    return send(response, unsupported('pagenumbers', query.get('pagenumbers'), ['none', ...EXPORT_PAGE_NUMBER_POSITIONS]));
  }
  const numberFormat = parseExportPageNumberFormat(query.get('pagenumberformat'));
  if (numberFormat === null) {
    return send(response, unsupported('pagenumberformat', query.get('pagenumberformat'), EXPORT_PAGE_NUMBER_FORMATS));
  }
  const numberFirst = parseExportPageNumberFirst(query.get('pagenumberfirst'));
  if (numberFirst === null) {
    return send(response, unsupported('pagenumberfirst', query.get('pagenumberfirst'), ['yes', 'no']));
  }

  // Which page an SVG is (SIB2-190). Only an SVG has one; for the others it is accepted and ignored.
  const page = parseExportPage(query.get('page'));
  if (page === null) return send(response, unsupported('page', query.get('page'), ['a page number from 1']));
  const barNumbers = parseExportBarNumbers(query.get('barnumbers'));
  if (barNumbers === null) return send(response, unsupported('barnumbers', query.get('barnumbers'), ['yes', 'no']));
  const blankStaves = parseExportBlankStaves(query.get('blankstaves'));
  if (blankStaves === null) return send(response, unsupported('blankstaves', query.get('blankstaves'), ['yes', 'no']));

  const written = parseExportWritten(query.get('written'));
  if (written === null) return send(response, unsupported('written', query.get('written'), ['yes', 'no']));

  // A saved part view (SIB2-314) carries its own instrument, so naming both is ambiguous rather than something to guess.
  const view = query.get('view');
  if (view !== null && view !== '' && instrument !== 'concert') {
    return send(response, problem(422, 'unsupported-view', 'a part view has its own instrument, so name either view or instrument, not both', { detail: { kind: 'unsupported-view', requested: view, supported: [] } }));
  }

  const outcome = await context.exporter.export(context.owner, scoreId, {
    format,
    instrument,
    paper,
    font,
    pageNumbers: position === null ? null : { position, format: numberFormat, first: numberFirst },
    ...(format === 'svg' ? { page } : {}),
    barNumbers,
    blankStaves,
    written,
    ...(view === null || view === '' ? {} : { view }),
  });
  if (!outcome.ok) {
    if (outcome.reason === 'no-such-part-view') {
      return send(response, unsupported('view', view, outcome.views.length === 0 ? ['(this chart has no saved part views)'] : outcome.views));
    }
    if (outcome.reason === 'no-such-page') {
      return send(
        response,
        unsupported('page', String(page), [outcome.pages === 1 ? 'page 1 (the chart has one page)' : `pages 1 to ${String(outcome.pages)}`]),
      );
    }
    return send(response, noSuchScore(scoreId));
  }
  return sendArtefact(response, outcome.artefact);
}

/**
 * 422 rather than 400: the request was perfectly readable, it asked for something this build
 * cannot produce. The list of what it *can* comes along, the same way an address miss ships the
 * bar's real onsets — an agent should branch on data rather than on prose (ADR-0008).
 */
function unsupported(what: string, requested: string | null, supported: readonly string[]): Problem {
  const kind = `unsupported-${what}`;
  return problem(
    422,
    kind,
    `${JSON.stringify(requested ?? '')} is not an export ${what} this build can produce; try ${supported.join(' or ')}`,
    { detail: { kind, requested, supported: [...supported] } },
  );
}

function sendArtefact(response: ServerResponse, artefact: Artefact): number {
  response.writeHead(200, {
    'content-type': artefact.contentType,
    'content-length': artefact.bytes.length,
    // Sanitised at the source, because the stem is the chart's title and a title is user text.
    'content-disposition': `attachment; filename="${artefact.filename}"`,
    'x-content-type-options': 'nosniff',
    // How many pages an SVG export has, so a client can fetch them all (SIB2-190).
    ...(artefact.pages === undefined ? {} : { 'x-sibei-pages': artefact.pages }),
  });
  response.end(artefact.bytes);
  return 200;
}

function noSuchScore(scoreId: Id): Problem {
  return problem(404, 'no-such-score', `there is no score with the id ${JSON.stringify(scoreId)}`);
}

function noSuchImport(id: JobId): Problem {
  return problem(404, 'no-such-import', `there is no import job with the id ${JSON.stringify(id)}`);
}

/** A source image the import does not have — a bad job id, a wrong owner, or an out-of-range page. */
function noSuchImage(id: JobId, index: string): Problem {
  return problem(
    404,
    'no-such-import-image',
    `import ${JSON.stringify(id)} has no source image at ${JSON.stringify(index)}`,
  );
}

/**
 * Photo import is switched off on this service (SIB2-201). 422, not 503: the request was readable and
 * waiting will not change the answer, so a client must not retry. Audio and NoteEvents imports are
 * unaffected, which the message says because that is what a person can do instead.
 */
function photoImportUnavailable(): Problem {
  return problem(
    422,
    'photo-import-unavailable',
    'photo import is not available on this service yet; audio import and NoteEvents .json import still work',
  );
}

/** This build was started without an OMR worker, so import is unavailable (but nothing else is). */
function noImportPipeline(): Problem {
  return problem(
    503,
    'worker-unavailable',
    'this server was started without an OMR worker, so import is unavailable; every other feature works',
  );
}

/**
 * An upload the boundary refused (ADR-0029). The `too-large` case is a 413 (it is about size, like
 * `readJsonBody`'s cap); everything else is a 422 — the request was readable, its content was not a
 * usable image. The reason travels in `detail` so a client branches on it (ADR-0008).
 */
function badUpload(reason: UploadRejection, message: string): Problem {
  const status = reason === 'too-large' ? 413 : 422;
  return problem(status, `bad-upload-${reason}`, message, { detail: { kind: 'bad-upload', reason } });
}

/**
 * A refused NoteEvents document (ADR-0040): always a 422, and each reason its own kind so a client can
 * tell a corrupt file from an engine that is ahead of us from an instrument we cannot notate yet. None
 * is retryable — the same bytes would be refused again — and none creates a job.
 */
function badNoteEvents(reason: 'malformed' | 'unsupported-version' | 'unsupported-instrument', message: string, problems: string[]): Problem {
  const detail = { kind: reason, problems };
  if (reason === 'unsupported-version') return problem(422, 'unsupported-note-events-version', message, { detail });
  if (reason === 'unsupported-instrument') return problem(422, 'unsupported-note-events-instrument', message, { detail });
  return problem(422, 'invalid-note-events', message, { detail });
}

/**
 * A refused MusicXML document (SIB2-152): always a 422 (too large included, since the cap here is the
 * format's, not the body's), each reason its own kind, none retryable, none creating a job.
 */
function badMusicXml(reason: 'malformed' | 'unsupported' | 'too-large', message: string): Problem {
  const detail = { kind: reason };
  if (reason === 'unsupported') return problem(422, 'unsupported-musicxml', message, { detail });
  return problem(422, 'invalid-musicxml', message, { detail });
}

function match(path: string, pattern: RegExp): Id | null {
  const found = pattern.exec(path);
  return found?.[1] === undefined ? null : decodeURIComponent(found[1]);
}

/**
 * A batch, from whatever the client sent. Both shapes are accepted: `operation` for the common
 * single edit, `operations` for a transactional list (ADR-0008). **One code path applies them**, so
 * a batch of one cannot behave differently from a lone operation — which is the sort of divergence
 * that only shows up in the one case nobody tested.
 */
export function batchFrom(body: unknown): Batch {
  const source = (body ?? {}) as {
    operation?: Operation;
    operations?: Operation[];
    expectedVersion?: number;
    dryRun?: boolean;
  };
  const operations = source.operations ?? (source.operation === undefined ? [] : [source.operation]);
  return {
    operations: Array.isArray(operations) ? operations : [],
    ...(source.expectedVersion === undefined ? {} : { expectedVersion: source.expectedVersion }),
    ...(source.dryRun === true ? { dryRun: true } : {}),
  };
}

/**
 * The expected version an undo/redo carries. `undefined` when the body omits it — the applier
 * refuses that with the same `missing-expected-version` a write gets, rather than this file guessing
 * a version the caller never established (KAN-607).
 */
function expectedVersionFrom(body: unknown): number | undefined {
  const value = (body as { expectedVersion?: unknown } | null)?.expectedVersion;
  return typeof value === 'number' ? value : undefined;
}

/** The id a duplicate should take, when the client names one; otherwise the applier mints it. */
function newIdFrom(body: unknown): string | undefined {
  const value = (body as { id?: unknown } | null)?.id;
  return typeof value === 'string' && value !== '' ? value : undefined;
}

export const MALFORMED = Symbol('malformed');

export async function readJsonBody(
  request: IncomingMessage,
  response: ServerResponse,
  maxBytes: number = MAX_BODY_BYTES,
): Promise<unknown | typeof MALFORMED> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > maxBytes) {
      // Answer and hang up. Without closing the connection the client goes on sending the rest of a
      // body we have already refused, and the request sits there until a timeout — which turns a
      // rejection into a stall, and a stall is a worse failure than the one being prevented.
      response.setHeader('connection', 'close');
      send(response, problem(413, 'body-too-large', `a request body is capped at ${maxBytes} bytes`));
      request.destroy();
      return MALFORMED;
    }
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // 400 rather than 422: this one was not even a request the server could read.
    send(response, problem(400, 'malformed-json', 'the request body is not valid JSON'));
    return MALFORMED;
  }
}

/** The raw-body reader's "I already answered 413" sentinel, the binary sibling of `MALFORMED`. */
const TOO_LARGE = Symbol('too-large');

/**
 * Read a raw binary body (an image upload), capped like `readJsonBody` but at the larger image cap.
 * No parsing: an upload is bytes, and what those bytes *are* is `validateUpload`'s decision, not this
 * reader's. On the cap it answers 413 and hangs up rather than draining a body it has already
 * refused, for the same reason `readJsonBody` does.
 */
async function readRawBody(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<Buffer | typeof TOO_LARGE> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_UPLOAD_BODY_BYTES) {
      response.setHeader('connection', 'close');
      send(response, problem(413, 'body-too-large', `an upload is capped at ${MAX_UPLOAD_BODY_BYTES} bytes`));
      request.destroy();
      return TOO_LARGE;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function methodNotAllowed(response: ServerResponse, allowed: string[]): number {
  response.setHeader('allow', allowed.join(', '));
  return send(response, problem(405, 'method-not-allowed', `try ${allowed.join(' or ')}`));
}

export function pathOf(request: IncomingMessage): string {
  const raw = request.url ?? '/';
  const query = raw.indexOf('?');
  return query === -1 ? raw : raw.slice(0, query);
}

/** The other half of the URL. Parsed here rather than in a handler, so routing sees only the path. */
export function queryOf(request: IncomingMessage): URLSearchParams {
  const raw = request.url ?? '/';
  const query = raw.indexOf('?');
  return new URLSearchParams(query === -1 ? '' : raw.slice(query + 1));
}

export function send(response: ServerResponse, outcome: Problem): number {
  return sendJson(response, outcome.status, outcome.body);
}

export function sendJson(response: ServerResponse, status: number, body: unknown): number {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    // No CORS headers at all, and a wildcard least of all (ADR-0029). The UI is served same-origin.
    'x-content-type-options': 'nosniff',
  });
  response.end(text);
  return status;
}
