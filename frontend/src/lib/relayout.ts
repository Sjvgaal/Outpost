/**
 * chessground measures its board once and does not notice CSS transforms. A
 * board created during a scale animation (an opening overlay, the crossfade
 * into the header) would place its pieces on a too-small grid. Call this when
 * such an animation ends; every Board re-measures and redraws if its size changed.
 */
export const RELAYOUT_EVENT = 'chessrep:relayout';

export function relayoutBoards(): void {
  window.dispatchEvent(new Event(RELAYOUT_EVENT));
}
