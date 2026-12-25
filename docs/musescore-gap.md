# Gap analysis: sibei-score against MuseScore Studio

A planning note, not a decision of record.

> **Status of the evidence (2026-12-24): from documentation, not measured.** The workflow comparison below is built from MuseScore 4's public handbook (handbook.musescore.org, read on that date; each fact carries its page) and from our own keymap and ops. **Nobody has timed a person doing these workflows in either app.** The agent that wrote this has no way to drive a desktop window (a Wayland session with no input tooling) and a scripted run would not measure a person's effort anyway. The one thing that *was* run is MuseScore Studio 4.7.8 in headless converter mode on our MusicXML export; see "Measured".
>
> Still needing a real, timed, human run: **enter a melody, fix a chord, add a repeat, make a part, export.** SIB2-303 stays open for that; a protocol is at the end.

## Where we already stand

| Area | MuseScore | sibei-score |
|---|---|---|
| Keyboard note input (N, durations, letters) | yes | yes (SIB2-155, `ui/lib/note-input.ts`) |
| Slurs, ties, tuplets, grace notes, fermata, ottava | yes | yes (ops `slur.*`, `tuplet.*`, `grace.*`, `fermata.*`, `ottava.*`) |
| Articulations (staccato, accent, marcato, scoop, plop, fall, doit) | yes | yes (SIB2-179, SIB2-309) |
| Dynamics, hairpins, lyrics, navigation marks | yes | yes |
| Multi-staff, voices, drums | yes | yes (ADR-0041) |
| MusicXML in/out, PDF out | yes | yes |
| Jazz chord typography | partial | yes, our own grammar and engraver |
| Undo/redo, live multi-surface editing | undo only | op log, browser, CLI and MCP |
| Playback with a cursor; MIDI export; MIDI keyboard input | yes | yes (playbackPlan and browser playback; `export --midi`; Web MIDI into note input), **never heard or tried by a human**. The rail's Mixer panel (SIB2-312) mutes, solos, sets volume and picks a synthesised sound per part and for the chords; it is a way of listening kept in the browser per chart, not stored in the chart, and the sounds are oscillator stand-ins, not instrument samples |
| Drag to move or re-pitch a note | yes | yes (SIB2-307, one undo step); not tried by a human |
| Searchable commands, rebindable shortcuts | shortcuts yes; no command search found in the handbook | Ctrl/⌘ K palette and rebinding (SIB2-308); not tried by a human |
| Authoring by an LLM | no | yes (epic E13) |

## Gaps (as of 2026-12-24)

Closed since this page was written, by code only (none has been hand-tried): 1 playback, 2 MIDI export and keyboard input, 3 drag, 4 command palette and shortcuts, 6 jazz articulations. Open:

5. **Chord notation systems**: only standard chord symbols. MuseScore adds Roman numerals and Nashville numbers (Add > Text) and fretboard diagrams. Since this was written we have guitar diagrams (SIB2-311, `meta set --chord-diagrams`, a fixed table of movable shapes, not a custom-fingering editor); the numeral styles are SIB2-310.
7. **Layout control**: no manual nudging of an object's position.
8. **Parts**: instrument parts are a render-time view; MuseScore has linked parts (below).
9. **Audio and video export, MEI, Braille**: MuseScore exports them (file-export page); we do not and have no plan to.

## Order

Gaps 1 to 4 and 6 were built in that order (playback and MIDI first, then direct manipulation and input, then the palette and the jazz articulations). What is left, in order of likely value: the timed human run (it decides whether keyboard chord entry and per-part layout, 2 and 8 here, outrank the rest), then 5 and 7. Cards are in Pandan epic SIB2-E14.

## Workflow comparison: from documentation, not measured

"MuseScore" cells are what the handbook says, with its page. "Ours" cells are what our keymap and panels do today. Counts are of *distinct documented actions*, an estimate of effort and not a timing.

### 1. Enter a melody
- **MuseScore**: `N` (or the pencil) opens note input; pick the duration with `1`-`9` (the handbook page quotes only 4/5/6 = eighth/quarter/half); letters `A`-`G` enter pitch, the octave is the one nearest the previous note, `Ctrl+Up/Down` shifts an octave; `0` is a rest; `Shift+W`/`Shift+Q` dot or change the value (a dot is not a plain `.`); `-`/`+`/`=` flat, sharp, natural before the note; `Shift+letter` stacks a chord note; `T` ties; `N` or `Esc` leaves. (basics/entering-notes-and-rests, basics/editing-notes-and-rests)
- **Ours**: `N`; `1`-`6` duration; `.` dots; `A`-`G` with the nearest octave and the key's accidentals; `Shift+letter` chord; `R` rest; `T` tie; `+`/`-`/`0` accidentals; `Esc`; a MIDI keyboard plays in. Bursts of keys undo as one step.
- **Read**: near parity on the documented keys. Differences worth a timed run: the handbook's dot key is `Shift+W` where ours is `.`; the handbook describes durations `1`-`9` (its page quotes only 4/5/6) against our `1`-`6`, 32nd to whole; I found no on-screen piano on our side (MuseScore has one on `P`).

### 2. Fix a chord
- **MuseScore**: select a note, `Ctrl+K`, type the symbol, `Space` next note/beat, `;` next beat, `Ctrl+Right/Left` next/previous bar, `Esc`; to edit, double-click. (text/chord-symbols)
- **Ours**: click the chord band above a bar to add one, click a symbol to edit it; the text is kept verbatim and checked by our chord grammar. As far as I found, chord entry always starts from a click; I did not find a key that walks from beat to beat.
- **Read**: this is our home ground (jazz typography, our own grammar), but **MuseScore is faster for typing a whole line of changes** because `Space`/`;` walk beat to beat from the keyboard, while we appear to need a click per chord (to be confirmed in the timed run). Candidate card: keyboard chord entry that walks beats.

### 3. Add a repeat
- **MuseScore**: select a measure, click a repeat barline, volta, D.S./D.C./Coda/Segno in the "Repeats & jumps" or "Barlines" palette (or drag it on). Play count in the Properties panel. The handbook states no shortcut. (notation/repeats/*)
- **Ours**: click the bar, then the Structure panel: barline, repeat, 1st/2nd ending, navigation mark; also `sbscore repeat|ending|nav`.
- **Read**: equivalent, both mouse-first with a panel. I found no play-count field on our side; our playback unfolds repeats and endings.

### 4. Make a part
- **MuseScore**: Parts button > Create new part > name > Open selected; a part is a *linked* score: edits in the score reach it, and Format > Style or a property change in the part desynchronises just that item; Layout panel eye icons choose its instruments and voices; one part per instrument exists by default. (basics/parts)
- **Ours**: the Part rail select previews a transposing instrument as a render-time view and `export --for` prints it. A saved **part view** (`partview set`, `export --view`, SIB2-314) adds a name and its own bars to a line, so one chart prints as several parts; page, fonts and styles are still not per part, and a part is not an editable document of its own.
- **Read**: the largest real gap for band charts. Part *content* (transposed, in the right clef) we have; part *layout* we do not.

### 5. Export
- **MuseScore**: File > Export, choose format, tick parts, "All parts combined", Export. PDF, SVG, PNG, audio (MP3, WAV, OGG, FLAC, AAC), MP4, MIDI, MusicXML 4.0, Braille, MEI. (file-management/file-export)
- **Ours**: Export rail (PDF, MusicXML, SVG or MIDI; paper and face); `sbscore export --pdf|--musicxml|--svg|--midi`; the API serves cached exports. No audio, PNG or MEI.
- **Read**: we cover the formats a lead-sheet writer needs; MIDI is in the rail's format control as well as `export --midi`.

### Also checked
- **Drag**: the handbook says a *range* can be moved by cut and paste or by clicking and dragging, and documents `Up/Down` and `Ctrl+Up/Down` for pitch. It does not state that a single note is dragged in pitch or time. Ours (SIB2-307) does both, as one undo step; that is not a claim to be ahead until both are tried.
- **Shortcuts and command search**: Preferences > Shortcuts has a search box, Define, Reset, Clear, Export and Import. A command palette is not stated. Ours has a palette and rebinding but **no import/export of a shortcut list**. (customization/keyboard-shortcuts)
- **Key clash worth knowing**: `Ctrl+K` is MuseScore's chord symbol; it is our palette. Both are rebindable on our side.
- Not read: the full default-shortcut table (basics/default-keyboard-shortcuts), the copy/paste and "adjusting elements" pages.

## Measured (the only parts that were run)

MuseScore Studio 4.7.8 (AppImage, headless converter mode, no window), given our MusicXML export of two fixtures:

- `jazz-articulations` opened and was drawn with the scoop, plop, fall and doit beside the heads, matching our own engraving; chord symbols read as `Dm7`, `G7`, `Cmaj7`; the instrument name came from our part name. So the new articulations survive a round trip into the reference app.
- `aaba-chart` (pickup bar, rehearsal letters, a repeat with 1st/2nd endings) opened and was drawn with the pickup bar, the start and end repeat signs, endings 1 and 2, rehearsal letters A to D, the double barline before C and all the chord symbols. Page layout differs (MuseScore broke the lines at its own widths and numbered the bars), as it would for any two engravers.
- Nothing here measures a person, or MuseScore's GUI. It shows only that our interchange is readable.

## Reference: `mcp-musescore`, a third-party MCP for MuseScore

Read on 2026-12-24 from the repo's README and `docs/` (github.com/ghchen99/mcp-musescore, MIT, active; the per-tool list is from `docs/tools.md`, **not** from the source, and **nothing was installed or run**). Kept as a reference for what an MCP can expose, not as a dependency.

**How it works.** A FastMCP server plus a plugin that runs *inside the MuseScore 4 GUI* (4.7 or newer; MuseScore 3 is not supported). The plugin reaches a local broker on port 8766 once someone clicks "Start bridge". It needs a running, open score, Python 3.13+, and has a 60 s call timeout. The dock panel is documented as verified on Windows only.

**What it exposes (about 100 tools).** One fine-grained verb per action, in these groups: score files (open, save, export to PDF/MIDI/MusicXML/PNG/audio, `make_part_score`); reading (`get_score` as LilyPond or JSON, 16 bars at a time; `render`, an image of the engraved page; `check_measures`, which finds bars that are too short or long); cursor and selection; notes, rests, tuplets, ties, lyrics, transpose, copy a passage; bars, time signature, tempo; staves and instruments; slurs, hairpins, dynamics, fermatas, articulations, chord symbols, rehearsal marks, breaks, spacing and style; per-voice writing and ties; a batch tool (`processSequence`). Stated limits: no glissandos or brackets, voltas only experimental, MusicXML-imported chord symbols unreadable until the score is saved and reopened.

| | `mcp-musescore` | ours (`/mcp`, `sbscore mcp`) |
|---|---|---|
| Runs against | a desktop GUI with a plugin and a live bridge | our own API; no GUI, hosted or local |
| Surface | ~100 verbs, one per UI action | 7 tools: `list_scores`, `read_score`, `create_score`, `edit_score`, `undo`, `redo`, `export_score`; `edit_score` takes our op batches |
| Atomicity and undo | `processSequence` stops at the first failure; `undo` | a batch is atomic and one undo; stale writes are refused (`currentVersion`) |
| Seeing the result | `render` returns an image | `export_score` PDF is the render |
| Checking the music | `check_measures` | `check_bars` (bars that do not fill the meter, SIB2-316), `lint_score` (authoring problems), `edit_score` `dryRun` (`invalidBars` before writing) |
| Reading | paged `get_score` (16 bars at a time) | `read_score` with a `bars` range (`"5-8"`), as a text projection or JSON |
| Auth | local only; auto-connect off because any local program can reach the broker | OAuth 2.1 and scoped `mcp:` tokens |

**What we could take from it (`check_bars` is done, SIB2-316; `read_score` paging turned out to exist already as its `bars` range, which this page first missed; the render-as-image idea is SIB2-318).** A way to get a render back as an image an agent can look at, not only a PDF.

**What it does not change.** It would let an agent drive MuseScore, which does not time a person, so the timed human run below stands. For interchange checks, the headless converter used under "Measured" is simpler and needs no plugin.

## Protocol for the timed human run (to close SIB2-303)

Same person, same tune (32 bars of AABA, with 8 chord changes per A), each app on a fresh document, stopwatch started at "ready" and stopped at "finished"; note slips and undos. Run each workflow twice and keep the second (the first is learning).

1. Enter the 8-bar A melody (given on paper) with the keyboard only.
2. Add the 8 chord changes to those bars.
3. Add a repeat with 1st and 2nd endings over bars 7-8.
4. Make a Bb (tenor sax) part from the concert chart.
5. Export a PDF and a MusicXML file.

Record time, key/click counts and what you had to look up, in a table under this heading.

