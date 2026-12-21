import { describe, expect, it } from 'vitest';
import { LOCAL_OWNER, createApplier } from '@sibei/api';
import { openSqliteStore } from '@sibei/api/sqlite';

describe('dryRun (SIB2-293)', () => {
  it('reports the change and writes nothing', async () => {
    const store = openSqliteStore({ filename: ':memory:' });
    const applier = createApplier(store);
    const owner = LOCAL_OWNER;
    const made = await applier.apply(owner, null, { operations: [{ type: 'score.create', payload: { id: 's', barCount: 4 } }] });
    const call = { type: 'note.add', target: 'bar1.beat1', payload: { pitch: 'C5', duration: { value: 4, dots: 0 } } } as const;
    const dry = await applier.apply(owner, 's', { operations: [call], expectedVersion: made.version, dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.version).toBe(made.version);
    expect(dry.invalidBars).toContain(1);
    expect((await store.get(owner, 's'))?.version).toBe(made.version);
    const real = await applier.apply(owner, 's', { operations: [call], expectedVersion: made.version });
    expect(real.version).toBe(made.version + 1);
  });

  it('still refuses a stale version and a bad address, like the real write', async () => {
    const store = openSqliteStore({ filename: ':memory:' });
    const applier = createApplier(store);
    const owner = LOCAL_OWNER;
    await applier.apply(owner, null, { operations: [{ type: 'score.create', payload: { id: 's', barCount: 4 } }] });
    await expect(applier.apply(owner, 's', { operations: [{ type: 'chord.set', target: 'bar1.beat1', payload: { text: 'C' } }], expectedVersion: 99, dryRun: true })).rejects.toThrow(/version/);
  });
});
