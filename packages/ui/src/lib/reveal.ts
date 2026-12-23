/**
 * Taking a person to a control (SIB2-308): the palette's "panel" and "selection" commands. Both work on the DOM the
 * score view already draws, so nothing here holds state: a `RailPanel` is a `<details data-panel=…>` (opening it fires
 * its own toggle, which remembers the choice), and the Selected inspector is `[data-testid=selected-pane]`.
 */

const FOCUSABLE = 'input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)';

/** Open the rail panel with this title, scroll it into view and focus its first control. False when there is no such panel. */
export function revealPanel(title: string): boolean {
  const panel = Array.from(document.querySelectorAll<HTMLDetailsElement>('details[data-panel]')).find((candidate) => candidate.dataset['panel'] === title);
  if (panel === undefined) return false;
  panel.open = true;
  panel.scrollIntoView({ block: 'nearest' });
  (panel.querySelector<HTMLElement>('.body')?.querySelector<HTMLElement>(FOCUSABLE) ?? panel.querySelector<HTMLElement>('summary'))?.focus({ preventScroll: true });
  return true;
}

/** Scroll the Selected inspector into view and focus its first control. False when nothing is selected. */
export function revealSelected(): boolean {
  const pane = document.querySelector<HTMLElement>('[data-testid="selected-pane"]');
  if (pane === null) return false;
  pane.scrollIntoView({ block: 'nearest' });
  pane.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
  return true;
}
