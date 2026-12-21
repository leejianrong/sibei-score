import { request as httpRequest } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApi, memoryBlobStore, silentLogger } from '@sibei/api';
import { openSqliteStore } from '@sibei/api/sqlite';
import type { Api, BlobKey, ManagedBlobStore, Operation, ScoreStore } from '@sibei/api';
import { musicXmlToScore } from '@sibei/codec';
import { dur, barViews } from '@sibei/model';

/**
 * `GET /v1/scores/:id/export` over real HTTP against a real store (V3, ADR-0006, Q81).
 *
 * A real socket, like the rest of the API's tests: calling the handler directly would skip the
 * guards ADR-0029 is about, and the export route is a *read* of the whole library, which is
 * precisely what the Host check exists to protect.
 */

/** A blob store that counts, so a cache hit can be asserted rather than inferred from the bytes. */
interface CountingBlobStore extends ManagedBlobStore {
  puts: BlobKey[];
  gets: BlobKey[];
}

function countingBlobStore(): CountingBlobStore {
  const inner = memoryBlobStore();
  const counter: CountingBlobStore = {
    puts: [],
    gets: [],
    get(key) {
      counter.gets.push(key);
      return inner.get(key);
    },
    put(key, bytes) {
      counter.puts.push(key);
      return inner.put(key, bytes);
    },
    stat: (key) => inner.stat(key),
    delete: (key) => inner.delete(key),
    copy: (from, to) => inner.copy(from, to),
  };
  return counter;
}

let store: ScoreStore;
let blobs: CountingBlobStore;
let api: Api;
let base: string;

beforeEach(async () => {
  store = openSqliteStore({ filename: ':memory:' });
  blobs = countingBlobStore();
  api = createApi({ store, blobs, logger: silentLogger });
  const { port } = await api.listen(0);
  base = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await api.close();
  await store.close();
});

const CREATE: Operation = {
  type: 'score.create',
  payload: { id: 'score-1', barCount: 4, title: 'Body and Soul', composer: 'Johnny Green' },
};

const note = (target: string, pitch: string): Operation => ({
  type: 'note.add',
  target,
  payload: { pitch, duration: dur(4) },
});

async function json(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${base}${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
  const text = await response.text();
  return { status: response.status, ...(text === '' ? {} : (JSON.parse(text) as object)) };
}

async function aChart(): Promise<void> {
  await json('POST', '/v1/scores', { operation: CREATE });
  await edit(note('bar1.beat1', 'Eb5'));
}

/**
 * An edit at whatever version the score is at now. Every write must name a version and one that does
 * not is refused (ADR-0003, KAN-607) — an export is a read and none of this file is about the check,
 * so the version is read rather than counted out by hand.
 */
async function edit(operation: Operation): Promise<Record<string, unknown>> {
  const at = (await json('GET', '/v1/scores/score-1')).version as number;
  return json('POST', '/v1/scores/score-1/ops', { operation, expectedVersion: at });
}

interface Download {
  status: number;
  bytes: Buffer;
  headers: Headers;
}

async function download(path: string): Promise<Download> {
  const response = await fetch(`${base}${path}`);
  return {
    status: response.status,
    bytes: Buffer.from(await response.arrayBuffer()),
    headers: response.headers,
  };
}

describe('exporting a chart as a PDF (V3, R0)', () => {
  it('renders the stored score and answers with the bytes', async () => {
    await aChart();
    const reply = await download('/v1/scores/score-1/export?format=pdf');

    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-type')).toBe('application/pdf');
    expect(reply.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(Number(reply.headers.get('content-length'))).toBe(reply.bytes.length);
    expect(reply.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('defaults the format to pdf when none is asked for', async () => {
    await aChart();
    const reply = await download('/v1/scores/score-1/export');
    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-type')).toBe('application/pdf');
  });

  it('names the download after the chart, with the title sanitised for the header', async () => {
    // The stem is user text going into a header. A title holding a quote or a newline would
    // otherwise be a way to write a header of one's own.
    await json('POST', '/v1/scores', {
      operation: { type: 'score.create', payload: { id: 'nasty', barCount: 2, title: 'a"b\r\nx: y' } },
    });
    const reply = await download('/v1/scores/nasty/export');
    expect(reply.headers.get('content-disposition')).toBe('attachment; filename="a b x y.pdf"');
  });

  it('falls back to "score.pdf" for a chart created without a title', async () => {
    // KAN-594 made an omitted title default to '' rather than to the word 'Untitled', so this is
    // the ordinary case now rather than an edge one. Verified rather than assumed: an empty stem
    // must not produce a `filename=".pdf"`, which is what a browser turns into a nameless download.
    await json('POST', '/v1/scores', {
      operation: { type: 'score.create', payload: { id: 'nameless', barCount: 2 } },
    });
    const reply = await download('/v1/scores/nameless/export');

    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-disposition')).toBe('attachment; filename="score.pdf"');
  });

  it('404s a score that is not there, in the shape every other route uses', async () => {
    const response = await fetch(`${base}/v1/scores/nope/export`);
    expect(response.status).toBe(404);
    expect((await response.json() as { error: { kind: string } }).error.kind).toBe('no-such-score');
  });

  it('405s anything but a GET, since an export is a read', async () => {
    await aChart();
    const response = await fetch(`${base}/v1/scores/score-1/export`, { method: 'POST' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
  });
});

describe('exporting a chart as MIDI (SIB2-305)', () => {
  it('answers with a Standard MIDI File', async () => {
    await aChart();
    const reply = await download('/v1/scores/score-1/export?format=midi');

    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-type')).toBe('audio/midi');
    expect(reply.headers.get('content-disposition')).toMatch(/\.mid"$/);
    expect(reply.bytes.subarray(0, 4).toString('ascii')).toBe('MThd');
  });
});

describe('exporting a chart as MusicXML (V8d, ADR-0004)', () => {
  it('answers with a MusicXML document the codec reads back', async () => {
    await aChart();
    const reply = await download('/v1/scores/score-1/export?format=musicxml');

    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-type')).toBe('application/vnd.recordare.musicxml+xml');
    expect(reply.headers.get('content-disposition')).toMatch(/\.musicxml"$/);

    const xml = reply.bytes.toString('utf8');
    expect(xml.startsWith('<?xml')).toBe(true);
    // Round the export back through the importer: the melody the chart holds is really in there.
    const { score } = musicXmlToScore(xml);
    const pitches = barViews(score).flatMap((bar) =>
      bar.items.filter((i) => i.kind === 'note').map((i) => `${i.pitch.step}${i.pitch.octave}`),
    );
    expect(pitches).toContain('E5');
  });

  it('exports a transposing part transposed, the same instrument view a PDF part uses', async () => {
    await aChart();
    const concert = (await download('/v1/scores/score-1/export?format=musicxml')).bytes.toString('utf8');
    const trumpet = (await download('/v1/scores/score-1/export?format=musicxml&instrument=bb-trumpet')).bytes.toString('utf8');
    // A B♭ trumpet part is written up a major second, so its bytes differ from the concert score's.
    expect(trumpet).not.toBe(concert);
  });
});

describe('the cache, keyed by (score version, format, instrument) — Q81', () => {
  it('exports an unchanged score twice to identical bytes, the second from the cache', async () => {
    await aChart();
    const first = await download('/v1/scores/score-1/export?format=pdf');
    const second = await download('/v1/scores/score-1/export?format=pdf');

    expect(second.bytes.equals(first.bytes)).toBe(true);
    // Identical bytes alone would prove only that the render is deterministic, which it is
    // anyway (Q39). One put across two exports is what proves the second one never rendered.
    expect(blobs.puts).toHaveLength(1);
    expect(blobs.gets).toHaveLength(2);
    expect(blobs.puts[0]).toMatch(/^export:local:score-1:v2:[0-9a-f]{16}:concert:a4:normal:pdf$/);
  });

  it('produces a different artefact after an edit, with no invalidation call anywhere', async () => {
    await aChart();
    const before = await download('/v1/scores/score-1/export');

    await edit(note('bar1.beat3', 'G5'));

    const after = await download('/v1/scores/score-1/export');
    expect(after.bytes.equals(before.bytes)).toBe(false);
    // Nothing was told to invalidate. The version moved, so the key moved, so the second export
    // missed and rendered — which is the whole of Q81's mechanism.
    expect(blobs.puts).toHaveLength(2);
    expect(blobs.puts[0]).toMatch(/^export:local:score-1:v2:/);
    expect(blobs.puts[1]).toMatch(/^export:local:score-1:v3:/);
  });

  it('goes back to the old artefact when the score goes back to the old version', async () => {
    // The other half of "no invalidation logic": a key is not consumed by being superseded.
    await aChart();
    const first = await download('/v1/scores/score-1/export');
    await edit(note('bar1.beat3', 'G5'));
    await download('/v1/scores/score-1/export');

    await json('DELETE', '/v1/scores/score-1');
    await aChart();
    const again = await download('/v1/scores/score-1/export');

    expect(again.bytes.equals(first.bytes)).toBe(true);
    expect(blobs.puts).toHaveLength(2);
  });

  it('never serves a deleted chart’s artefact to a new one that reuses its id', async () => {
    // The hole in "(score version, format, instrument)" taken literally: deleting a score
    // destroys its log, so a new score with the same id starts again at version 1. Id and
    // version together are therefore not unique over time, and without something else in the key
    // the second chart is served the first one's PDF.
    await aChart();
    const first = await download('/v1/scores/score-1/export');

    await json('DELETE', '/v1/scores/score-1');
    await json('POST', '/v1/scores', { operation: CREATE });
    await edit(note('bar1.beat1', 'C4'));

    const second = await download('/v1/scores/score-1/export');
    expect(second.bytes.equals(first.bytes)).toBe(false);
  });

  it('caches each paper and each face on its own key, never serving one for another', async () => {
    // The same class of bug as the id reuse above: a key that named fewer things than the render
    // depended on would hand somebody a Letter request and an A4 page. Q38 wants both papers;
    // ADR-0030 makes the face the reader's choice per render.
    await aChart();
    const variants = [
      '?paper=a4&font=normal',
      '?paper=letter&font=normal',
      '?paper=a4&font=jazz',
      '?paper=letter&font=jazz',
    ];
    const bytes = [];
    for (const variant of variants) bytes.push((await download(`/v1/scores/score-1/export${variant}`)).bytes);

    // Four renders, four keys, four distinct artefacts.
    expect(blobs.puts).toHaveLength(4);
    expect(new Set(blobs.puts).size).toBe(4);
    expect(new Set(bytes.map((buffer) => buffer.toString('base64'))).size).toBe(4);

    // And every one of them comes back from the cache as itself.
    for (const [index, variant] of variants.entries()) {
      const again = await download(`/v1/scores/score-1/export${variant}`);
      expect(again.bytes.equals(bytes[index]!)).toBe(true);
    }
    expect(blobs.puts).toHaveLength(4);
  });

  it('defaults to A4 and the engraved face, and says so in the key', async () => {
    await aChart();
    const bare = await download('/v1/scores/score-1/export');
    const spelled = await download('/v1/scores/score-1/export?paper=a4&font=normal');
    // One put across both: the defaults resolve to the same key rather than a second one.
    expect(blobs.puts).toHaveLength(1);
    expect(spelled.bytes.equals(bare.bytes)).toBe(true);
  });

  it('does not bump the score’s version, because generating an artefact is not an edit', async () => {
    await aChart();
    const before = await json('GET', '/v1/scores/score-1');
    await download('/v1/scores/score-1/export');
    await download('/v1/scores/score-1/export');
    const after = await json('GET', '/v1/scores/score-1');

    // The same distinction ADR-0028's migration write-back turns on: a read that produced
    // something must not look to a client like somebody else's write (ADR-0003).
    expect(after.version).toBe(before.version);
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(after.score).toEqual(before.score);
  });

  it('keeps the log to the operations that were applied, and no export among them', async () => {
    await aChart();
    await download('/v1/scores/score-1/export');
    const operations = await store.operations('local', 'score-1');
    expect(operations.map((entry) => entry.operation.type)).toEqual(['score.create', 'note.add']);
  });
});

describe('instrument parts are a render-time view (V6, ADR-0016)', () => {
  it('renders a part on its own cache key, distinct from the concert score', async () => {
    await aChart();
    const concert = await download('/v1/scores/score-1/export?instrument=concert');
    const tenor = await download('/v1/scores/score-1/export?instrument=bb-tenor');

    expect(tenor.status).toBe(200);
    expect(tenor.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    // A transposed part is different ink from the concert chart.
    expect(tenor.bytes.equals(concert.bytes)).toBe(false);
    // Two renders, two keys — the instrument is what tells them apart.
    expect(blobs.puts).toHaveLength(2);
    expect(blobs.puts.some((key) => key.includes(':concert:'))).toBe(true);
    expect(blobs.puts.some((key) => key.includes(':bb-tenor:'))).toBe(true);
  });

  it('names a part download after its instrument', async () => {
    await aChart();
    const reply = await download('/v1/scores/score-1/export?instrument=bb-tenor');
    expect(reply.headers.get('content-disposition')).toBe('attachment; filename="Body and Soul - Bb Tenor.pdf"');
  });

  it('leaves the stored score exactly as it was — a part stores nothing (ADR-0016)', async () => {
    await aChart();
    const before = await json('GET', '/v1/scores/score-1');
    await download('/v1/scores/score-1/export?instrument=eb-alto');
    await download('/v1/scores/score-1/export?instrument=f-horn');
    const after = await json('GET', '/v1/scores/score-1');

    expect(after.version).toBe(before.version);
    expect(after.score).toEqual(before.score);
    // And the log carries no part among its operations.
    expect((await store.operations('local', 'score-1')).map((entry) => entry.operation.type)).toEqual([
      'score.create',
      'note.add',
    ]);
  });
});

describe('the page and the face are the reader’s choice (Q38, ADR-0030)', () => {
  it('renders Letter differently from A4', async () => {
    await aChart();
    const a4 = await download('/v1/scores/score-1/export?paper=a4');
    const letter = await download('/v1/scores/score-1/export?paper=letter');
    expect(letter.status).toBe(200);
    expect(letter.bytes.equals(a4.bytes)).toBe(false);
  });

  it('renders the handwritten face differently from the engraved one', async () => {
    // A lead sheet is read in a Real Book face as often as an engraved one, so an export that
    // could only emit Bravura would contradict ADR-0030 rather than merely miss a feature.
    await aChart();
    const normal = await download('/v1/scores/score-1/export?font=normal');
    const jazz = await download('/v1/scores/score-1/export?font=jazz');
    expect(jazz.status).toBe(200);
    expect(jazz.bytes.equals(normal.bytes)).toBe(false);
  });
});

describe('exporting a chart as SVG, a page at a time (SIB2-190)', () => {
  it('answers with the page markup and says how many pages there are', async () => {
    await aChart();
    const first = await download('/v1/scores/score-1/export?format=svg');
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('image/svg+xml');
    expect(first.headers.get('x-sibei-pages')).toBe('1');
    expect(first.headers.get('content-disposition')).toBe('attachment; filename="Body and Soul - page 1.svg"');
    expect(first.bytes.toString('utf8').startsWith('<svg')).toBe(true);
  });

  it('422s a page past the end or not a number, naming what there is', async () => {
    await aChart();
    const past = await fetch(`${base}/v1/scores/score-1/export?format=svg&page=4`);
    expect(past.status).toBe(422);
    expect((await past.json() as { error: unknown }).error).toMatchObject({ kind: 'unsupported-page' });
    const junk = await fetch(`${base}/v1/scores/score-1/export?format=svg&page=zero`);
    expect(junk.status).toBe(422);
  });
});

describe('a format or an instrument this build cannot produce (ADR-0008)', () => {
  it('422s an unknown format and lists what there is', async () => {
    await aChart();
    const response = await fetch(`${base}/v1/scores/score-1/export?format=docx`);
    expect(response.status).toBe(422);
    expect((await response.json() as { error: unknown }).error).toMatchObject({
      kind: 'unsupported-format',
      detail: { kind: 'unsupported-format', requested: 'docx', supported: ['pdf', 'musicxml', 'svg', 'midi'] },
    });
  });

  it('422s an unknown instrument, and renders the parts V6 added', async () => {
    // V6c turned the render-time part view on (ADR-0016): the five transposing instruments render,
    // and the parameter was already in the key from V3 (Q81) so this needed no cache migration.
    await aChart();
    const bad = await fetch(`${base}/v1/scores/score-1/export?instrument=tuba`);
    expect(bad.status).toBe(422);
    expect((await bad.json() as { error: { kind: string } }).error.kind).toBe('unsupported-instrument');

    expect((await download('/v1/scores/score-1/export?instrument=concert')).status).toBe(200);
    expect((await download('/v1/scores/score-1/export?instrument=bb-trumpet')).status).toBe(200);
  });

  it('422s an unknown paper rather than quietly handing back A4', async () => {
    // A silent fallback is the same failure as an address snapping to the nearest note: the
    // caller gets the wrong thing and never finds out.
    await aChart();
    const response = await fetch(`${base}/v1/scores/score-1/export?paper=a5`);
    expect(response.status).toBe(422);
    expect((await response.json() as { error: unknown }).error).toMatchObject({
      kind: 'unsupported-paper',
      detail: { kind: 'unsupported-paper', requested: 'a5', supported: ['a4', 'letter'] },
    });
    // And nothing was rendered or cached for it.
    expect(blobs.puts).toEqual([]);
  });

  it('422s an unknown face and lists the two there are', async () => {
    await aChart();
    const response = await fetch(`${base}/v1/scores/score-1/export?font=comic`);
    expect(response.status).toBe(422);
    expect((await response.json() as { error: unknown }).error).toMatchObject({
      kind: 'unsupported-font',
      detail: { kind: 'unsupported-font', requested: 'comic', supported: ['normal', 'jazz'] },
    });
  });

  it('refuses before it reads, so an unknown format on a missing score is still 422', async () => {
    expect((await fetch(`${base}/v1/scores/nope/export?format=docx`)).status).toBe(422);
  });
});

describe('the boundary guards apply to an export too (ADR-0029)', () => {
  it('refuses a rebound read of a chart, which is what the Host check is for', async () => {
    await aChart();
    const reply = await raw('GET', '/v1/scores/score-1/export');
    expect(reply.status).toBe(403);
    expect(reply.body).not.toContain('%PDF');
  });

  it('scopes an export to the principal, like every other read', async () => {
    await aChart();
    const other = createApi({
      store,
      blobs,
      logger: silentLogger,
      authenticate: () => Promise.resolve({ owner: 'someone-else' }),
    });
    const { port } = await other.listen(0);
    try {
      expect((await fetch(`http://127.0.0.1:${port}/v1/scores/score-1/export`)).status).toBe(404);
    } finally {
      await other.close();
    }
  });

  it('exposes no filesystem path, even though the blob store is one', async () => {
    await aChart();
    const reply = await download('/v1/scores/score-1/export');
    for (const [name, value] of reply.headers) {
      expect(`${name}: ${value}`).not.toMatch(/\/home\/|\/tmp\/|[A-Z]:\\\\|\.db\b/);
    }
  });
});

/** A raw request, for the one header `fetch` refuses to let a test set. */
function raw(method: string, path: string): Promise<{ status: number; body: string }> {
  const { port } = new URL(base);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { host: '127.0.0.1', port: Number(port), path, method, headers: { host: 'evil.example' }, setHost: false },
      (response) => {
        let text = '';
        response.on('data', (chunk) => (text += String(chunk)));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body: text }));
      },
    );
    request.on('error', reject);
    request.end();
  });
}
