import { request as httpRequest } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApi, memoryBlobStore, silentLogger } from '@sibei/api';
import { openSqliteStore } from '@sibei/api/sqlite';
import type { Api, BlobKey, ManagedBlobStore, Operation, ScoreStore } from '@sibei/api';
import { musicXmlToScore } from '@sibei/codec';
import { dur, barViews } from '@sibei/model';

/**
 * Saved part views over real HTTP (SIB2-314): `partview.set` through the ops route, then `export?view=`. A view is the
 * render-time part given a name and its own bars to a line, so the proof is that it prints exactly what the same
 * request without a view prints, plus the layout it adds, and that every wrong ask is a 422 that says what there is.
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
  payload: { id: 'score-1', barCount: 8, title: 'Body and Soul' },
};

async function json(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${base}${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
  const text = await response.text();
  return { status: response.status, ...(text === '' ? {} : (JSON.parse(text) as object)) };
}

async function edit(operation: Operation): Promise<void> {
  const at = (await json('GET', '/v1/scores/score-1')).version as number;
  const reply = await json('POST', '/v1/scores/score-1/ops', { operation, expectedVersion: at });
  expect(reply.status, JSON.stringify(reply)).toBeLessThan(300);
}

async function aChart(): Promise<void> {
  await json('POST', '/v1/scores', { operation: CREATE });
  for (let bar = 1; bar <= 8; bar += 1) {
    await edit({ type: 'note.add', target: `bar${bar}.beat1`, payload: { pitch: 'Eb5', duration: dur(4) } });
  }
}

interface Download {
  status: number;
  text: string;
  bytes: Buffer;
  headers: Headers;
}

async function download(path: string): Promise<Download> {
  const response = await fetch(`${base}${path}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, text: bytes.toString('utf8'), bytes, headers: response.headers };
}

/** The systems an SVG page draws: five `se-stafflines` rects to a system of a one-staff chart. */
const systems = (svg: string): number => (svg.match(/class="se-stafflines"/g) ?? []).length / 5;
const problemOf = (reply: Download): { kind: string; detail: { supported: string[] } } =>
  (JSON.parse(reply.text) as { error: { kind: string; detail: { supported: string[] } } }).error;
const svg = (query: string): Promise<Download> => download(`/v1/scores/score-1/export?format=svg${query}`);

describe('exporting a saved part view', () => {
  it('prints the same bytes as the instrument alone when the view only names an instrument', async () => {
    await aChart();
    await edit({ type: 'partview.set', payload: { name: 'Trumpet', instrument: 'bb-trumpet' } });
    const view = await svg('&view=Trumpet');
    const plain = await svg('&instrument=bb-trumpet');
    expect(view.status).toBe(200);
    expect(view.text).toEqual(plain.text);
    expect(view.text).not.toEqual((await svg('')).text);
  });

  it('breaks lines where the view says, and the chart itself is untouched', async () => {
    await aChart();
    expect(systems((await svg('')).text)).toBe(2);
    await edit({ type: 'partview.set', payload: { name: 'Wide', barsPerSystem: 8 } });
    expect(systems((await svg('&view=Wide')).text)).toBe(1);
    expect(systems((await svg('')).text)).toBe(2);
    // A different number of lines is not a different chart: the stored score has no barsPerSystem of its own.
    const stored = (await json('GET', '/v1/scores/score-1')) as { score: { meta: { barsPerSystem?: number } } };
    expect(stored.score.meta.barsPerSystem).toBeUndefined();
  });

  it('names the download after the view and caches it apart from the plain export', async () => {
    await aChart();
    await edit({ type: 'partview.set', payload: { name: 'Alto sax', instrument: 'eb-alto', barsPerSystem: 2 } });
    const first = await download('/v1/scores/score-1/export?format=pdf&view=Alto%20sax');
    expect(first.status).toBe(200);
    expect(first.headers.get('content-disposition')).toContain('Body and Soul - Alto sax.pdf');
    const puts = blobs.puts.length;
    await download('/v1/scores/score-1/export?format=pdf&view=Alto%20sax');
    expect(blobs.puts.length).toBe(puts);
    await download('/v1/scores/score-1/export?format=pdf');
    expect(blobs.puts.length).toBe(puts + 1);
  });

  it('refuses a view that is not there, listing the ones that are', async () => {
    await aChart();
    const none = await svg('&view=Ghost');
    expect(none.status).toBe(422);
    expect(problemOf(none).kind).toBe('unsupported-view');
    await edit({ type: 'partview.set', payload: { name: 'Wide', barsPerSystem: 8 } });
    expect(problemOf(await svg('&view=Ghost')).detail.supported).toEqual(['Wide']);
  });

  it('refuses a view and an instrument together rather than choosing one', async () => {
    await aChart();
    await edit({ type: 'partview.set', payload: { name: 'Wide', barsPerSystem: 8 } });
    const both = await svg('&view=Wide&instrument=eb-alto');
    expect(both.status).toBe(422);
    expect(problemOf(both).kind).toBe('unsupported-view');
  });

  it('follows an edit to the view: change its bars to a line and the next export differs', async () => {
    await aChart();
    await edit({ type: 'partview.set', payload: { name: 'Wide', barsPerSystem: 8 } });
    expect(systems((await svg('&view=Wide')).text)).toBe(1);
    await edit({ type: 'partview.set', payload: { name: 'Wide', barsPerSystem: 2 } });
    expect(systems((await svg('&view=Wide')).text)).toBe(4);
    await edit({ type: 'partview.rm', payload: { name: 'Wide' } });
    expect((await svg('&view=Wide')).status).toBe(422);
  });
});
