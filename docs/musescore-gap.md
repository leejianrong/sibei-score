# Gap analysis: sibei-score against MuseScore Studio

A planning note, not a decision of record. **Method and limits:** it rests on MuseScore's public handbook (note input, palettes, playback, mixer, chord symbols, fretboard diagrams) and on a read of our own op set and UI keymap. Nobody has yet *run* MuseScore and timed the workflows. SIB2-303 does that and should correct this page. Sibelius is commercial, so it is out of scope until the MuseScore pass is done.

## Where we already stand

| Area | MuseScore | sibei-score |
|---|---|---|
| Keyboard note input (N, durations, letters) | yes | yes (SIB2-155, `ui/lib/note-input.ts`) |
| Slurs, ties, tuplets, grace notes, fermata, ottava | yes | yes (ops `slur.*`, `tuplet.*`, `grace.*`, `fermata.*`, `ottava.*`) |
| Staccato / accent / marcato | yes | yes; fall, doit and scoop are not modelled |
| Dynamics, hairpins, lyrics, navigation marks | yes | yes |
| Multi-staff, voices, drums | yes | yes (ADR-0041) |
| MusicXML in/out, PDF out | yes | yes |
| Jazz chord typography | partial | yes, our own grammar and engraver |
| Undo/redo, live multi-surface editing | undo only | op log, browser, CLI and MCP |
| Authoring by an LLM | no | yes (epic E13) |

## Gaps

1. **Playback**: none. MuseScore plays the score with a cursor, a mixer and per-instrument sounds. The biggest gap.
2. **MIDI**: no MIDI keyboard input, no MIDI export.
3. **Direct manipulation**: no drag to move, retime or re-pitch in the browser; edits go through the inspector and keys.
4. **Discoverability**: MuseScore has palettes and a properties panel. We have rail panels and a `?` overlay; no searchable command palette, no remappable shortcuts.
5. **Chord notation systems**: only standard chord symbols. No Nashville numbers or Roman numerals, no fretboard diagrams.
6. **Jazz articulations**: fall, doit, scoop, plop.
7. **Layout control**: no manual nudging of an object's position.
8. **Parts**: instrument parts exist as a render-time view; MuseScore has linked parts with their own layout.

## Order

Playback first (1, with MIDI export), then direct manipulation and MIDI input, then the rest. Cards are in Pandan epic SIB2-E14.
