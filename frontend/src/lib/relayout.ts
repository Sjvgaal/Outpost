/**
 * chessground measures its board with getBoundingClientRect, so a board
 * measured during a scale animation keeps a grid of the wrong size. Boards
 * re-fit themselves after any resize once their ancestors stop animating
 * (`Board.svelte`); call this when an animation that did not resize a board
 * ends (an opening overlay, the crossfade into the header) to re-fit them all.
 */
export const RELAYOUT_EVENT = 'chessrep:relayout';

export function relayoutBoards(): void {
  window.dispatchEvent(new Event(RELAYOUT_EVENT));
}
