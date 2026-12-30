<script lang="ts">
  /**
   * The pages, as pages.
   *
   * **A vertical stack of discrete whole sheets**, each keeping its full bottom whitespace, a
   * page number in the left gutter once there is more than one page, and a dashed rule between
   * them labelled "page turn". Not a pager, and the bottom of a sheet is never cropped: that
   * white is where the chart *stops* on the printed page, and trimming it would make the screen
   * disagree with the paper about the one thing ADR-0015 says they must agree on.
   *
   * The markup goes in with `{@html}` because the engraver emits **markup**, not DOM nodes
   * (ADR-0030) — the same string the server hands to pdfkit, byte for byte, and there is a test
   * that says so.
   *
   * **Hit-testing (V4c) reads the click, not the markup.** A click on `.sheet` is converted from
   * screen pixels into that page's own `viewBox` units — plain arithmetic against
   * `getBoundingClientRect()`, never `getBBox` or `measureText` (ADR-0015) — and handed to the
   * caller, which owns every musical decision about what the point landed on. This component
   * never looks inside `page.svg` to answer that.
   *
   * The selection box is drawn as a sibling overlay, positioned in percentage space over the
   * same sheet, so it can never edit — and can never desync from — the engraver's own markup.
   */
  import { DRAG_THRESHOLD_PX } from '../lib/drag.js';
  import type { RenderedPage } from '../lib/render.js';

  export interface Point {
    x: number;
    y: number;
  }

  /** Just the rectangle an overlay needs — a note box, a chord box and a beat slot all satisfy it. */
  interface OverlayBox {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  interface Props {
    pages: readonly RenderedPage[];
    /** The chart's title, for each sheet's label (SIB2-269). */
    title?: string;
    /** The text projection `sbscore show` prints, kept off-screen as the sheet's text alternative (SIB2-269). */
    projection?: string;
    /** Which item is selected, and its box in that page's layout units. */
    selection?: { pageIndex: number; box: OverlayBox } | null;
    /** The second note of a slur being built (SIB2-168), shift-clicked beside the selected one. */
    rangeSelection?: { pageIndex: number; box: OverlayBox } | null;
    /** The other items of a multi-selection (SIB2-278), each boxed like the primary one. */
    multiSelection?: { pageIndex: number; box: OverlayBox }[];
    /** Which chord is selected (V5e) — drawn the same way, since only one thing is selected at once. */
    chordSelection?: { pageIndex: number; box: OverlayBox } | null;
    /** Which bar is selected (V7c) — a bracket over the whole bar rather than a tight box on one glyph. */
    barSelection?: { pageIndex: number; box: OverlayBox } | null;
    /** The bar being played (SIB2-304), washed so the ear and the eye keep together. */
    playhead?: { pageIndex: number; box: OverlayBox } | null;
    /** The note-input caret (SIB2-155): the box of the previewed note, engraved by the one render path. */
    caret?: { pageIndex: number; box: OverlayBox } | null;
    /** The empty beat under the pointer, where a click would add a chord (V5e). */
    addHint?: { pageIndex: number; box: OverlayBox } | null;
    /** The note or rest a click here would select (SIB2-275), lit faintly so the target is visible before the click. */
    hoverItem?: { pageIndex: number; box: OverlayBox } | null;
    /** A click on a sheet, translated into that page's own layout units. */
    onselect?: (pageIndex: number, point: Point, extend: boolean, additive: boolean, pxPerUnit?: number) => void;
    /** The pointer moving over (or leaving, with `null`) a sheet, in that page's layout units. */
    onhover?: (pageIndex: number, point: Point | null, pxPerUnit?: number) => void;
    /**
     * A press on a sheet (SIB2-307): return true to arm a drag from it. Mouse and pen only, so a finger still scrolls.
     * The drag becomes real once the pointer has travelled `DRAG_THRESHOLD_PX`; before that, `ondragend` says so
     * (`moved` false) and the click is the sheet's own.
     */
    ondragstart?: (pageIndex: number, point: Point, pxPerUnit?: number) => boolean;
    ondragmove?: (pageIndex: number, point: Point, pxPerUnit?: number) => void;
    /** `commit` false is a cancel (Escape, or the pointer lost); `moved` false is a press that never became a drag. */
    ondragend?: (pageIndex: number, point: Point, commit: boolean, moved: boolean, pxPerUnit?: number) => void;
    /** Where a drag would land: a ghost of the note, or the place it would go. */
    dragPreview?: { pageIndex: number; box: OverlayBox; kind: 'pitch' | 'move' } | null;
  }

  const { pages, title = '', projection = '', selection = null, rangeSelection = null, multiSelection = [], chordSelection = null, barSelection = null, playhead = null, caret = null, addHint = null, hoverItem = null, onselect, onhover, ondragstart, ondragmove, ondragend, dragPreview = null }: Props = $props();
  const multi = $derived(pages.length > 1);

  /** Screen pixels per layout unit of this page as drawn, which turns a pixel slop into layout units (SIB2-275). */
  function scaleOf(index: number, event: MouseEvent): number | undefined {
    const page = pages[index];
    if (page === undefined) return undefined;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return rect.width === 0 ? undefined : rect.width / page.layout.width;
  }

  function pointOf(index: number, event: MouseEvent): Point | null {
    const page = pages[index];
    if (page === undefined) return null;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * page.layout.width,
      y: ((event.clientY - rect.top) / rect.height) * page.layout.height,
    };
  }

  // A drag of a note (SIB2-307). The sheet captures the pointer so the drag survives leaving it, and swallows the click
  // the browser sends when the button comes up.
  let press: { index: number; id: number; x: number; y: number; moved: boolean; last: Point } | null = null;
  let swallowClick = false;

  function handleDown(index: number, event: PointerEvent): void {
    if (ondragstart === undefined || event.button !== 0 || event.pointerType === 'touch') return;
    const point = pointOf(index, event);
    if (point === null || !ondragstart(index, point, scaleOf(index, event))) return;
    press = { index, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, last: point };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function handlePointerMove(index: number, event: PointerEvent): void {
    if (press === null || press.id !== event.pointerId) return;
    if (!press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD_PX) return;
    const point = pointOf(index, event);
    if (point === null) return;
    press.moved = true;
    press.last = point;
    ondragmove?.(index, point, scaleOf(index, event));
  }

  function finishDrag(index: number, event: PointerEvent | null, commit: boolean): void {
    if (press === null) {
      // The button coming up after an Escape: the click that follows is still part of the abandoned drag.
      if (swallowClick) setTimeout(() => (swallowClick = false), 0);
      return;
    }
    const done = press;
    press = null;
    if (event !== null) {
      try {
        (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
      } catch {
        // already released
      }
    }
    if (done.moved) {
      swallowClick = true;
      // Released by the pointer: the click comes at once. Cancelled by a key: it comes when the button is let go.
      if (event !== null) setTimeout(() => (swallowClick = false), 0);
    }
    const point = event === null ? done.last : (pointOf(index, event) ?? done.last);
    ondragend?.(done.index, point, commit && done.moved, done.moved, event === null ? undefined : scaleOf(index, event));
  }

  function handleCancel(event: KeyboardEvent): void {
    if (press !== null && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finishDrag(press.index, null, false);
    }
  }

  function handleClick(index: number, event: MouseEvent): void {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (onselect === undefined) return;
    const point = pointOf(index, event);
    if (point !== null) onselect(index, point, event.shiftKey, event.ctrlKey || event.metaKey, scaleOf(index, event));
  }

  function handleMove(index: number, event: MouseEvent): void {
    if (onhover === undefined) return;
    onhover(index, pointOf(index, event), scaleOf(index, event));
  }

  /** An overlay box positioned in percentage space over the sheet, so it tracks zoom for free. */
  function boxStyle(box: OverlayBox, page: RenderedPage): string {
    return (
      `left: ${(box.x / page.layout.width) * 100}%;` +
      `top: ${(box.y / page.layout.height) * 100}%;` +
      `width: ${(box.width / page.layout.width) * 100}%;` +
      `height: ${(box.height / page.layout.height) * 100}%;`
    );
  }
</script>

<svelte:window onkeydowncapture={handleCancel} />

<!-- The text alternative to the engraved sheet (SIB2-269): the same projection `sbscore show` prints (ADR-0009), off-screen
     and named by each sheet's `aria-describedby`. Not hidden from assistive technology, only from the eye. -->
{#if projection !== ''}
  <pre class="sr-only" id="sheet-text" data-testid="sheet-text">{projection}</pre>
{/if}
<div class="sheets">
  {#each pages as page, index (page.index)}
    {#if index > 0}
      <div class="turn">page turn</div>
    {/if}
    <div class="sheet-block">
      <div class="sheet-wrap">
        {#if multi}
          <div class="gutter">
            <span class="n">{index + 1}</span><span class="of">of {pages.length}</span>
          </div>
        {/if}
        <!-- A spatial hit-test over engraved positions. The sheet is one focus stop (Tab reaches it, SIB2-268): the arrow keys,
             Delete and Escape then act on the selection through the keymap in `ScoreView`, so the keyboard needs no
             per-note tab stops. `role="application"` because it takes its own keys; its label names the page. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div
          class="sheet"
          role="application"
          tabindex="0"
          aria-label={`Sheet music${title === '' ? '' : `: ${title}`}, page ${index + 1} of ${pages.length}`}
          aria-describedby={projection === '' ? undefined : 'sheet-text'}
          onclick={(event) => handleClick(index, event)}
          onpointerdown={(event) => handleDown(index, event)}
          onpointermove={(event) => handlePointerMove(index, event)}
          onpointerup={(event) => finishDrag(index, event, true)}
          onpointercancel={(event) => finishDrag(index, event, false)}
          onmousemove={(event) => handleMove(index, event)}
          onmouseleave={() => onhover?.(index, null)}
        >
          {@html page.svg}
          {#if barSelection !== null && barSelection.pageIndex === index}
            <div class="hit barsel" style={boxStyle(barSelection.box, page)}></div>
          {/if}
          {#if playhead !== null && playhead.pageIndex === index}
            <div class="hit playhead" data-testid="playhead" style={boxStyle(playhead.box, page)}></div>
          {/if}
          {#if caret !== null && caret.pageIndex === index}
            <div class="hit caret" data-testid="note-input-ghost" style={boxStyle(caret.box, page)}></div>
          {/if}
          {#if dragPreview !== null && dragPreview.pageIndex === index}
            <div class={`hit dragpreview ${dragPreview.kind}`} data-testid="drag-preview" data-kind={dragPreview.kind} style={boxStyle(dragPreview.box, page)}></div>
          {/if}
          {#if hoverItem !== null && hoverItem.pageIndex === index}
            <div class="hit hoveritem" data-testid="hover-item" style={boxStyle(hoverItem.box, page)}></div>
          {/if}
          {#if selection !== null && selection.pageIndex === index}
            <div class="hit selected" style={boxStyle(selection.box, page)}></div>
          {/if}
          {#each multiSelection as extra, at (at)}
            {#if extra.pageIndex === index}
              <div class="hit selected" data-testid="picked-item" style={boxStyle(extra.box, page)}></div>
            {/if}
          {/each}
          {#if rangeSelection !== null && rangeSelection.pageIndex === index}
            <div class="hit selected" style={boxStyle(rangeSelection.box, page)}></div>
          {/if}
          {#if chordSelection !== null && chordSelection.pageIndex === index}
            <div class="hit selected" style={boxStyle(chordSelection.box, page)}></div>
          {/if}
          <!-- The add-a-chord marker: a faint dashed target with a plus, shown only where a click
               would land a new chord — never over one that is already there. -->
          {#if addHint !== null && addHint.pageIndex === index && (chordSelection === null || chordSelection.pageIndex !== index)}
            <div class="hit addhint" style={boxStyle(addHint.box, page)}><span>＋</span></div>
          {/if}
        </div>
      </div>
    </div>
  {/each}
</div>

<style>
  .sheets {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  /* one page = one discrete sheet, whole, including the white at the bottom.
     That white is information: it is where the chart stops on the printed page. */
  .sheet-block {
    width: 100%;
    display: flex;
    justify-content: center;
  }

  .sheet-wrap {
    position: relative;
    width: var(--sheet-w);
    padding-left: 44px;
  }

  .sheet {
    position: relative;
    background: var(--paper);
    box-shadow: var(--sheet-shadow);
    outline: 1px solid var(--sheet-edge);
    outline-offset: -1px;
    cursor: pointer;
  }
  .sheet:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .sheet :global(svg) {
    display: block;
    width: 100%;
    height: auto;
    pointer-events: none;
  }

  /* Positioned in percentage space over the sheet, so it tracks zoom without its own math and
     can never touch the engraver's own markup underneath it. */
  .hit {
    position: absolute;
    pointer-events: none;
    border-radius: 2px;
  }
  /* A selected note must read at 50% zoom as well as 100%: a solid ring a couple of pixels clear of the ink and a halo
     of the accent, not a hairline on the head (SIB2-275). The overlay never covers the ink, so the engraving is untouched. */
  .hit.selected {
    background: color-mix(in srgb, var(--accent) 28%, transparent);
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    box-shadow: 0 0 0 5px var(--accent-wash);
  }
  /* Where a drag would land (SIB2-307): the note ghosted at its new height, or a solid ring on the place it would go. */
  .hit.dragpreview.pitch {
    background: var(--accent-wash);
    outline: 1.5px dashed var(--accent);
  }
  .hit.dragpreview.move {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  /* The target under the pointer: a faint ring, lighter than a selection so the two are never confused. */
  .hit.hoveritem {
    outline: 1.5px solid color-mix(in srgb, var(--accent) 45%, transparent);
    outline-offset: 2px;
  }
  /* The note-input caret: a dashed frame and a wash over the previewed note, plus a bar at its left edge
     that reads as the insertion point. The note under it is real ink from the engraver, not drawn here. */
  .hit.caret {
    background: var(--accent-wash);
    outline: 1.5px dashed var(--accent);
    outline-offset: 1px;
    box-shadow: -3px 0 0 var(--accent);
  }
  /* A selected bar is a region, not a glyph: a lighter wash and a full outline so it reads as
     "this whole bar" without burying the ink it sits over. */
  .hit.playhead {
    background: var(--accent-wash);
    border-left: 3px solid var(--accent);
    pointer-events: none;
  }
  .hit.barsel {
    background: var(--accent-wash);
    outline: 1.5px solid var(--accent);
    outline-offset: 0;
  }
  /* The add-a-chord affordance: a dashed target with a centred plus, keyed to the pointer. */
  .hit.addhint {
    border: 1px dashed var(--accent);
    border-radius: 2px;
    background: var(--accent-wash);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .hit.addhint span {
    color: var(--accent);
    font-size: 12px;
    line-height: 1;
    opacity: 0.9;
  }

  .gutter {
    position: absolute;
    left: 0;
    top: 0;
    width: 44px;
    padding-right: 15px;
    text-align: right;
    font-size: 12px;
    color: var(--ink-faint);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.01em;
  }
  .gutter .n {
    display: block;
    padding-top: 2px;
  }
  .gutter .of {
    display: block;
    font-size: 9.5px;
    color: var(--ink-faint);
    opacity: 0.7;
  }

  /* between two sheets: this is a page turn on a music stand, so it gets named */
  .turn {
    width: var(--sheet-w);
    margin: 0 auto;
    padding: 22px 0 22px 44px;
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--ink-faint);
    font-size: 12px;
    letter-spacing: 0.01em;
    text-transform: none;
  }
  .turn::before,
  .turn::after {
    content: "";
    flex: 1;
    border-top: 1px dashed var(--rule);
  }

  @media (max-width: 900px) {
    /* The width stays `--sheet-w`, which the score view sets from the zoom and, fitted, from the stage (SIB2-331, SIB2-340):
       a `width: 100%` here made the sheet depend on its own container and never shrink. */
    .sheet-wrap,
    .turn {
      padding-left: 0;
    }
    .gutter {
      position: static;
      width: auto;
      text-align: left;
      padding: 0 0 7px;
    }
    .gutter .n,
    .gutter .of {
      display: inline;
    }
  }
</style>
