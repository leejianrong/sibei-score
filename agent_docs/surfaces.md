# The two surfaces: the CLI and the browser

Both are HTTP clients of `/v1/` (ADR-0002). Neither holds a store, an applier, or a render path
beyond what it needs to draw. They cannot disagree because there is one API behind them.

## The CLI, and the text projection

`packages/cli`. The CLI is an **HTTP client of the API** — never a second write path, which is
the entire point. It holds no store and cannot reach one: with the server stopped, no verb it
offers can change a score, and a test asserts exactly that.

```sh
pnpm serve                                  # or `sbscore serve --port N --data PATH`
pnpm sbscore new --title "Body and Soul" --key Db --bars 32
pnpm sbscore note add <id> bar1.beat1 --pitch Db5 --dur 8
pnpm sbscore show <id>                      # the text projection
pnpm sbscore export <id> -o out/            # the PDF. --paper, --font, -o a file or a directory
pnpm sbscore --help                         # every verb, the address forms, the exit codes
```

`sbscore serve` hands the API a **directory blob store beside the sqlite file**, so the export
cache survives a restart rather than living in a process-lifetime `Map`.

**The binary was `sibei` until 2026-08-01** (KAN-599, CONTEXT.md D67, and a status note on
ADR-0008). It collided with an unrelated product of the same author, `sibei-flow`, which had
already settled the convention: `sbflow`, `sbflow_worker/`, `~/.config/sbflow/`. So `sb<product>`
is a family convention rather than an abbreviation invented here, and the repo keeps its
`sibei-score` name — exactly parallel. **No verb and no exit code changed**, which is the part that
mattered: those are the contract (ADR-0008), and the name is not. The env vars are `SBSCORE_URL`
and `SBSCORE_DATA`; the ADRs still say `sibei` in their bodies and that is correct, because a dated
decision records what was decided.

The library lives at `${XDG_DATA_HOME:-~/.local/share}/sbscore/scores.db`, with the blob cache
beside it. **A pre-rename library at the old path is adopted once**, by moving the whole directory,
and only when the default path is in use — `--data` and `SBSCORE_DATA` name a path on purpose.
Renaming the default without that would have orphaned a live library *silently*: the new path does
not exist, so a fresh empty database appears beside a full one and nothing says so. It moves the
directory in one `rename` rather than file by file because that is **atomic and cannot
half-complete**, and because it carries SQLite's `-wal` and `-shm` sidecars, which hold committed
data under WAL mode. A failed move raises rather than falling through to a fresh database.

**`sbscore export` renders nothing.** It is an HTTP client like every other verb and holds no
renderer — `tests/cli/no-second-render-path.test.ts` fails if `packages/cli` so much as imports
`@sibei/pdf`, `@sibei/layout` or `@sibei/engrave`. One render path, the same way there is one
write path.

**A filename off a socket is not a path.** The server sanitises the download name at source
because it goes in a `Content-Disposition` header and its stem is the chart's title — and the
CLI re-derives it anyway, because "the server already checked" is what makes a client the weak
half of a pair, and the CLI is the half that turns a name into a write. Two layers: an allowlist
strictly narrower than anything the server can emit (so it never rejects a legitimate name), and
a containment assertion against the directory the caller chose. The allowlist is free; the
assertion states the property, so a later change to the allowlist cannot quietly stop enforcing
it.

`--json` on every verb, and errors are JSON too when it is set — **flat**, so `currentVersion`
and an address miss's `onsets` are one level down rather than three. **Exit codes are a
contract** (ADR-0008): `0` ok, `1` usage, `2` validation, `3` bad address, `4` stale-version
conflict, `5` not found, `6` no server, `7` refused, `8` already exists. Adding one is fine;
changing what a number means breaks every script anybody wrote. They are tested through a real
subprocess as well as in-process, because a number returned from a function is not the contract
— a number the shell sees is.

Every `unsupported-<parameter>` the export route can answer with maps to `2`, **matched by
prefix** rather than a case per parameter, so a parameter added server-side lands on validation
rather than silently on usage.

`sbscore serve` is not in SLICES.md's V2 build plan. It had to exist anyway: V2's demo is "author a
chart entirely from the CLI", and without it there is nothing for the CLI to talk to.

### The projection is a contract

`packages/model/src/projection.ts`, ADR-0009 — not ad-hoc formatting. Agents depend on the format,
so it changes deliberately and has its own tests:

```
Body and Soul — Johnny Green — key Db, 4/4, 8 bars — Ballad
  ! = needs review · 1 bar does not fill the meter

 1 |Ebm7  Ab7|         |         |         |
   bar1   n1 db5/8  n2 eb5/8  n3 f5/4  n4 gb5/2
   bar2!  n1 f5/4~  n2 r/4
 5 |         |         |         |         |

Address: bar1.n2  or  bar1.beat1.5  or  note-2
Onsets only: a beat with nothing on it is an error listing the bar's real onsets.
```

Four-bar rows, matching the printed layout — a line-per-bar format parses more easily and was
rejected anyway, because the four-bar grouping is what a reader takes structure from. `~` marks a
tie on the side it points; `(3)` a triplet member; `r` a rest; `!` anything flagged. Empty bars
print no melody line, so a blank 32-bar chart stays under 700 characters — R2 is that an agent
can read a chart *cheaply*.

**It prints the addresses the CLI accepts, and the legend is built from a real object in the
score.** That is the design principle the whole addressing scheme rests on: reading the
projection is how an agent learns to write one. The `nK` labels here and `resolveAddress`
therefore have to agree about everything, rests included.

**The review line is `reviewSummary(score)` in `packages/model/src/review.ts`, not a template
literal inside the projection** (V4b). It moved out because the browser's score rail shows review
state in the projection's own words, and two surfaces phrasing the same fact separately is the
thing this architecture exists to prevent — a test asserts the projection's line *is* the summary's
sentence. It also means KAN-597 (a blank chart reporting every bar as under-filled) is a one-file
change rather than a hunt.

The worked example above is checked, and it needed to be: the code printed `1 bar do not fill the
meter` for a single bar, while this file's example already documented `does not`. **The doc was
right and the code was wrong** — the less common direction, and nothing pinned the singular until
V4b did. A deliberate change to an ADR-0009 contract, which is the only way that contract may
change.

It is lossy on purpose — confidence, spelling pins, repeats, endings and annotations are not in
it — so `sbscore open` (the full structured dump) must stay the thing that carries them.

## The browser

`packages/ui`. Svelte 5 + Vite (ADR-0022). A library view with search, and a score view that
**opens a chart, edits a note or rest (V4c), and repaints when something else edits it (V4d)**. It
is an HTTP client of `/v1/` exactly like the CLI — it holds no store, no applier and no renderer
beyond `layout` + `engrave`.

**Live updates are an `EventSource`, and the browser decides nothing on the wire** (`lib/events.ts`,
V4d). `watchScore` opens `GET /v1/scores/:id/events` and forwards a `changed` frame's version and a
`deleted` frame; `ScoreView`'s `$effect` opens exactly one stream per mounted chart and re-reads
only when the version it is told about is not the one on screen — the same recovery a stale save
does, because the server's payload is `{version}` and nothing else (`server.md`). A change the
browser made itself, the stream's opening catch-up frame, and a frame mid-save are all no-ops. The
whole path is proved end-to-end by `tests/browser/`, which boots `serve` + `vite` + a real Chromium.

**It composes `layout()` + `engravePage()` itself, in six lines.** It does not call
`renderScoreToSvg`, even though that function is pure and is precisely the composition it wants:
`@sibei/pdf`'s only export entry re-exports `pdf.ts`, so importing it drags **pdfkit** and a
`Buffer` into a browser bundle. Moving the pure half somewhere framework-free was considered and
declined — a subpath export would make the "no `@sibei/pdf`" guard a *nuanced* answer instead of a
flat no, and a guard you have to qualify is a guard that erodes. What holds the two together
instead is an integration test asserting the UI's SVG is **byte-identical** to
`renderScoreToSvg`'s across every fixture × paper × face.

**The design came before the code, and that is the rule for UI work here.** Phase 1 is a
self-contained HTML mockup published for approval — built around *real* engraver output, inlined,
because a mockup of a notation app that fakes the notation cannot be judged. Phase 2 implements it
and checks real screenshots against it. Three things the mockup found by looking, which no brief
would have specified: page 1 of the nasty chart is ~40% white below the last system and **that
whitespace is information** (it is where the chart stops on the page, so nothing crops it); an
under-filled bar and a correct one **render identically**, so review state has to live in the
chrome or it is invisible; and `GET /v1/scores` carries six fields and no review state, which is
why the library is a list and not a gallery with badges.

**A chart that came from an import opens beside its scan (V14b, ADR-0019).** The score view fetches
`GET /v1/scores/:id/source` for every chart it opens; when that names an import, `SourcePane.svelte`
draws the retained page images (`GET /v1/imports/:jobId/images/:index`) in a two-column split with the
engraved sheet, each side its own scroll and its own zoom, and a "Show/Hide scan" toggle in the stage
bar. A chart with no scan behind it (hand-authored, duplicated) gets the empty source shape and the
view is exactly as before — no pane, no error. The pane is only ever `<img>`s: it holds no
`layout`/`engrave`, changes nothing about the *rendered* score (the byte-identical-SVG rule still
governs the sheet, which V14b does not touch), and is a picture viewer over the ground truth a human
corrects the recognised chart against. Correcting the parse itself — shading the flags, the
no-sections prompt, `sbscore reparse` — is later V14 sub-PRs.

**The dev server proxies `/v1/`** so the UI is same-origin, which is what ADR-0029's guards
require. `strictPort` is deliberate — it refuses an occupied port rather than sliding to the next
one, because a silent port change is the kind of lie this repo dislikes.

**`tsc -p` cannot read a `.svelte` file**, so this is the one package whose `typecheck` entry is
`svelte-check`. It runs inside the existing `typecheck` job. Do not assume the root script is
uniformly `tsc` — and note that `tests/arch/framework-free.test.ts` sweeps `.svelte` as well as
`.ts` for the same reason: a guard on the UI reading only its `.ts` would be checking the quiet
half of the package.

**Keyboard note input (SIB2-155).** `N` (or the stage bar's Note input button) opens a mode with a caret (lane, bar,
onset), a keypad (`NoteInputPanel.svelte`) and a `?` shortcut overlay. The logic is pure in `lib/note-input.ts`: `actionForKey`
is the key map, `stepInput(state, action, ctx)` returns the next state and the **ordinary ops** (`note.add`/`rest.add`
qualified by lane, `note.rm` for overwrite and Backspace, `note.set` for arrows/accidentals/ties, `bar.add`), so every entry
is undoable by replay and has a CLI verb. Digits are durations **inside the mode only** (Sibelius keypad order, 1 = 32nd … 6 =
whole); outside it they still pick a voice, and inside it voice is Ctrl+Alt+1-4. The state keeps no history: "the previous note"
is the item that ends at the caret, read from the score, and `ScoreView` runs actions through a queue so each step reads the
score the last one left. One key action is one batch is one undo; cross-request coalescing would need the op log to group
batches (ADR-0003), which this does not change. The preview is `ghostScore()`: a copy of the score with the next note at the
caret, rendered through the one `layout()` + `engravePage()` path; the adapter only boxes the note whose id is `GHOST_ID`.

**Multi-selection (SIB2-278).** The selection is ids: the clicked note, the shift-click range to a second note (the same second click the slur control uses, now also a range), ctrl/cmd-clicked additions, a shift-clicked bar range, or Ctrl/Cmd A for the active staff (`lib/selection.ts`: `itemsBetween`/`itemsInBars`/`itemsInStaff`, pure). With more than one picked, `SelectionPanel` rides above the sheet; each button is a `SelectionEdit` that `selectionOps` expands into ordinary ops (`note.set` pitch/duration/tie/articulations, `note.rm`/`rest.rm`, `note.move`) sent as **one batch, so one ctrl-Z undoes it**. A step move takes the key signature accidental for the new step.

**Copy, cut, paste, duplicate (SIB2-279).** A **clip** (`@sibei/model` `clip.ts`: `copyRange`, `Clip`) is the JSON `sbscore range copy` prints and the browser holds in `lib/clipboard.ts` (and puts on the system clipboard as text). `range.paste` (target `bar9.beat1`, payload `{clip}`, fresh ids recorded in `ids`) replaces the span it covers; `range.clear` empties whole bars; both live in `api/src/ops/range-ops.ts`, so a `batch` and MCP `edit_score` carry them. A paste never transposes, refuses another meter, a tuplet that would straddle a barline and a span past the last bar. In the browser Ctrl/Cmd C, X, V arrive as clipboard events (no permission) and act on the picked items or the selected bar; the selection toolbar has Copy, Cut, Duplicate and Paste here. Not built: paste-with-transposition into another key.

## Keymap, command palette, rebinding (SIB2-268, SIB2-308)

`packages/ui/src/lib/keymap.ts` is the one table of score-view keys: each `ChartAction` has default chord texts (`Mod+Shift+Z`), and the person's overrides live in `localStorage` (`sibei.shortcuts`, only the actions they changed). `chartActionFor`, the `?` overlay (which has Change/Reset) and the palette all read the chords **in force**, never the defaults. A key may belong to one action only (`setShortcut` refuses a clash). The note-input keys (`actionForKey`) are the mode's and are not rebindable.

`lib/commands.ts` is the palette's registry (Ctrl/⌘ K, `CommandPalette.svelte`, mounted in `App.svelte`). Every command names the ops it reaches (`ops`); `tests/unit/ui-commands.test.ts` fails when an `OPERATION_TYPES` entry is reached by none, when a keymap action has no command, or when `RAIL_PANELS` drifts from the `<RailPanel title=…>` list in `ScoreView.svelte`. Add a new op or panel and that test tells you to give it a command. A palette command takes a person to the control (`lib/reveal.ts`) rather than running an op that needs a value; the open chart registers itself through `lib/palette-host.ts`.

## Dragging a note (SIB2-307)

`lib/drag.ts` (pure) plans a drop from the layout the sheet was drawn from: over another beat, bar or staff it is a **move** (`selectionOps`' sibling `moveOps` in `selection.ts`: `note.rm` + `rest.add` + `range.paste`, as one batch); on its own beat a vertical drag is a **re-pitch** (`selectionOps` 'step'). `SheetStack` owns the pointer events (capture, the 5px threshold, swallowing the click after a drag, Escape to cancel); `ScoreView` owns the gesture state and submits through `runOps`, so a drag is one batch and one undo. There is no drag-specific op: do not add one. A move gives the notes new ids, like cut and paste.

## The score view's rail: three groups (SIB2-321)

The rail's panels sit under three headings, in the order a person works. The axis is where a setting lives, which is
also what an agent needs to know:

- **Chart** is what is stored in the chart and travels with it: Transpose, Staves and voices, Title block, Tempo,
  Clef and key, Chord symbols.
- **Page** is how it is laid out and printed: Bars per line, Layout, Page setup, Footer, Face, Paper, Page numbers,
  Bar numbers, Blank staves. (Several are render choices that are *not* stored; each panel's (i) says which.)
- **Parts and export** is leaving the chart: Transposing parts, Part, Export.

The headings are plain labels, not collapsible: every panel keeps its own open/closed memory (`rail-panels.ts`), and
the command palette reaches a panel by name whatever group it is in (`RAIL_PANELS` in `lib/commands.ts`). Dorico's modes
(Write, Engrave, Play, Print) were the reference; a mode switch that hides panels was not taken because every panel
here is one click away and a hidden control is one a palette search has to un-hide. Revisit if the rail grows past
about twenty panels.
