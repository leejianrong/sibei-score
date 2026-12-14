import { describe, expect, it } from 'vitest';
import { OPERATION_EXAMPLES, OPERATION_TYPES, applyOperation } from '@sibei/api';
import type { Operation } from '@sibei/api';

/** SIB2-291: every verb has a worked example, and every example still works. */
describe('operation examples', () => {
  it('cover exactly the client verbs', () => {
    expect(Object.keys(OPERATION_EXAMPLES).sort()).toEqual(OPERATION_TYPES.filter((t) => t !== 'score.import').sort());
  });

  for (const type of OPERATION_TYPES.filter((t) => t !== 'score.import')) {
    it(`${type}: the example applies`, () => {
      const { setup = [], call } = OPERATION_EXAMPLES[type as keyof typeof OPERATION_EXAMPLES];
      expect(call.type).toBe(type);
      const start: Operation = { type: 'score.create', payload: { id: 'ex', barCount: 4 } };
      let score = type === 'score.create' ? null : applyOperation(null, start).score;
      for (const op of setup) score = applyOperation(score, op).score;
      expect(() => applyOperation(score, call)).not.toThrow();
    });
  }
});

describe('docs/llm-guide.md', () => {
  it('is the rendered guide (run `pnpm guide:llm` after changing an example)', async () => {
    const { readFileSync } = await import('node:fs');
    const { renderOperationGuide } = await import('@sibei/api');
    const file = readFileSync(new URL('../../docs/llm-guide.md', import.meta.url), 'utf8');
    expect(file).toBe(renderOperationGuide());
  });
});
