# LLM transcripts (SIB2-299)

Each file is one prompt and the tool calls a model emitted for it, replayed free of charge by
`tests/api/llm-replay.test.ts` through the real MCP tools. `"$latest"` in `expectedVersion` means the version the
last read or write reported. A step with `expectError` must be refused with that `kind` (and message text): this is
how a recovery from a mistake is pinned. Add a transcript when a tool change should keep an agent flow working.
Transcripts are hand-written to match what a model plausibly sends; recording from live runs (paid, opt-in) is not
built yet.
