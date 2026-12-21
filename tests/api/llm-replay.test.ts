import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_OWNER, MCP_TOOLS, McpToolError, createApplier } from '@sibei/api';
import type { ScoreStore } from '@sibei/api';
import { createServerBackend } from '../../packages/api/src/mcp/backend.js';
import { openSqliteStore } from '@sibei/api/sqlite';

/**
 * SIB2-299, the free half of the LLM-in-the-loop harness: recorded tool-call transcripts (what a model
 * emitted for a prompt) are replayed through the real MCP tools over a real applier and store, and the
 * resulting chart is judged. It proves that the tools, their errors and the chart text still do what a
 * transcript assumes; it does not prove a model would write the transcript (that needs paid runs, opt-in).
 * `$latest` in an `expectedVersion` stands for the version the model's last read or write reported.
 */

interface Step {
  tool: string;
  args: Record<string, unknown>;
  expectError?: { kind: string; messageIncludes?: string };
}
interface Transcript {
  prompt: string;
  setup?: { chartText: string };
  steps: Step[];
  expect: { projectionIncludes: string[] };
}

const dir = new URL('../fixtures/llm-eval/', import.meta.url);
const stores: ScoreStore[] = [];
afterEach(async () => {
  while (stores.length > 0) await stores.pop()?.close();
});

describe('LLM transcripts replayed through the MCP tools', () => {
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const transcript = JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as Transcript;
    it(`${file}: ${transcript.prompt}`, async () => {
      const store = openSqliteStore({ filename: ':memory:' });
      stores.push(store);
      const backend = createServerBackend({
        owner: LOCAL_OWNER,
        reader: store,
        applier: createApplier(store),
        exporter: undefined as never,
      });
      const run = async (tool: string, args: Record<string, unknown>) => {
        const found = MCP_TOOLS.find((candidate) => candidate.name === tool);
        if (found === undefined) throw new Error(`no tool ${tool}`);
        return found.run(backend, args);
      };

      let chartId = 'c';
      let latest = 0;
      const track = (result: { structuredContent?: unknown }): void => {
        const sc = result.structuredContent as { version?: number; scoreId?: string } | undefined;
        if (typeof sc?.version === 'number') latest = sc.version;
        if (typeof sc?.scoreId === 'string') chartId = sc.scoreId;
      };

      if (transcript.setup !== undefined) track(await run('create_score', { id: 'c', chartText: transcript.setup.chartText }));
      for (const step of transcript.steps) {
        const args = JSON.parse(JSON.stringify(step.args).replace('"$latest"', String(latest)));
        if (step.expectError !== undefined) {
          const error = await run(step.tool, args).then(
            () => null,
            (thrown: unknown) => thrown,
          );
          expect(error, `${step.tool} should have been refused`).toBeInstanceOf(McpToolError);
          expect((error as McpToolError).kind).toBe(step.expectError.kind);
          if (step.expectError.messageIncludes !== undefined) expect((error as McpToolError).message).toContain(step.expectError.messageIncludes);
          continue;
        }
        const result = await run(step.tool, args);
        if (args.dryRun !== true) track(result);
        if (step.tool === 'create_score') chartId = (args.id as string | undefined) ?? chartId;
      }

      const read = await run('read_score', { id: chartId });
      const projection = (read.structuredContent as { projection: string }).projection;
      for (const needle of transcript.expect.projectionIncludes) expect(projection).toContain(needle);
    });
  }
});
