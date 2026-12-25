# Connecting an agent over MCP

sibei-score speaks the Model Context Protocol two ways. Both run the **same tools** (`packages/api/src/mcp/tools.ts`),
so a result is the same whichever door you use.

> **Status: nothing here has been tried against a real client.** No hosted server is deployed yet (SIB2-157), so
> the remote setup below is what the code and the protocol say, checked by tests against our own server, not by
> ChatGPT or Claude connecting to it. The local stdio route is the one you can use today.

## The tools

| Tool | Needs | What it does |
|---|---|---|
| `list_scores` | read | Your charts: id, version, key, title, composer |
| `read_score` | read | The chart as a text projection (or `format: "json"`); `bars: "5-8"` reads only those bars |
| `lint_score` | read | Authoring problems, each with an address |
| `check_bars` | read | Only the bars that do not fill the meter, by how many beats |
| `export_score` | read | PDF or MusicXML (a PDF comes back as an embedded resource) |
| `create_score` | write | A new chart, from operations or `chartText` |
| `edit_score` | write | A batch of operations at the version you read; `dryRun: true` checks it first |
| `undo`, `redo` | write | Step the chart's history |

Read tools are marked `readOnlyHint: true` in `tools/list`; none is marked destructive, because every write is an
undoable batch. `docs/llm-guide.md` lists the operations a write can carry.

## Local: `sbscore mcp` (stdio)

For a client that launches a process (Claude Desktop, an editor). It is an HTTP client of the API, so start the
app first (`pnpm serve`, or the container) and point it at that:

```json
{
  "mcpServers": {
    "sibei-score": {
      "command": "pnpm",
      "args": ["--dir", "/path/to/sibei-score", "-s", "sbscore", "mcp", "--url", "http://127.0.0.1:4321"]
    }
  }
}
```

A local install needs no sign-in. Against a hosted server the process uses the token `sbscore auth login` stored,
or `SBSCORE_TOKEN`.

## Remote: `POST /mcp` (hosted mode only)

A local install has no `/mcp`; hosted mode does. Give a client the URL `https://<your-host>/mcp`.

| | |
|---|---|
| Transport | Streamable HTTP, **stateless**: one `POST`, one JSON answer (`202` for a notification). `GET` and `DELETE` answer `405`; there is no SSE stream and no session id. |
| Protocol versions | `2025-06-18`, `2025-03-26`, `2024-11-05` |
| Auth | OAuth 2.1 bearer token, `mcp:read` / `mcp:write` scopes. A cookie is never accepted here, and a CLI token (`read`/`write`) is refused. |
| Discovery | An unauthenticated call gets `401` with `WWW-Authenticate: Bearer resource_metadata=…`; the metadata is at `/.well-known/oauth-protected-resource`, the server's at `/.well-known/oauth-authorization-server` |
| Registration | Dynamic client registration at `/v1/auth/oauth/register`; **public clients only** (`token_endpoint_auth_method: none`) |
| Flow | Authorization code with PKCE `S256` only; consent is a page in the browser (`#/authorize`); the access token is an `sbs_` token |

A client that can discover the metadata, register itself, and use PKCE needs nothing configured beyond the URL.
A client that wants a **pre-registered client id and secret** will not work: we issue neither.

### Claude

Add a custom connector with the `/mcp` URL and sign in when the consent page opens. For Claude Desktop or Claude
Code, the stdio route above also works against a hosted server with `sbscore auth login`.

### ChatGPT

From OpenAI's help pages and developer docs (read 2026-12-25, not tested here): ChatGPT connects to a custom MCP
server by URL, needs it reachable over public HTTPS, supports Streamable HTTP and SSE, and supports OAuth, no auth,
or mixed auth. Which of the two OAuth flows it uses, and whether it relies on dynamic client registration, was not
settled by anything I could read, so **that is the thing to check first** if a connect fails with an OAuth client
error. Plan availability and whether Developer Mode is needed have changed over time; follow OpenAI's current page.

- <https://help.openai.com/en/articles/12584461-developer-mode-and-full-mcp-connectors-in-chatgpt-beta>
- <https://developers.openai.com/api/docs/guides/developer-mode>

### Anything else

If a client cannot do OAuth with dynamic registration, use the CLI instead: `sbscore` reads and edits the same
charts and `sbscore mcp` gives a stdio client the same tools.

## What is checked

`tests/api/mcp.test.ts` pins the tool list per scope, the annotations, and that every input schema stays plain JSON
Schema (no `$ref`, `oneOf`, `anyOf` or `allOf`; every property typed; arrays have items) so a strict client
accepts it. `tests/cli/mcp.test.ts` proves stdio and `/mcp` return the same results.
