<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Chessground } from 'chessground';
  import { renderResized } from 'chessground/render';
  import { renderResized as renderAutoPiecesResized } from 'chessground/autoPieces';
  import type { Api } from 'chessground/api';
  import type { Config } from 'chessground/config';
  import type { DrawShape } from 'chessground/draw';
  import type { Color, Key } from 'chessground/types';
  import { lazy } from '../lib/lazy';
  import { ms } from '../lib/motion';
  import { RELAYOUT_EVENT } from '../lib/relayout';

  interface Props {
    fen: string;
    orientation: Color;
    turnColor?: Color;
    lastMove?: [Key, Key] | undefined;
    check?: boolean;
    /** Legal destinations; omit (or viewOnly) for a static board. */
    dests?: Map<Key, Key[]>;
    viewOnly?: boolean;
    coordinates?: boolean;
    shapes?: DrawShape[];
    /** Mount chessground only when near the viewport. */
    lazyMount?: boolean;
    onmove?: (orig: Key, dest: Key) => void;
    testid?: string;
    /** Change to force the board back to `fen` (e.g. after a move the trainer rejects). */
    resetToken?: number;
  }

  let {
    fen,
    orientation,
    turnColor = 'white',
    lastMove,
    check = false,
    dests,
    viewOnly = false,
    coordinates = false,
    shapes = [],
    lazyMount = true,
    onmove,
    testid,
    resetToken = 0,
  }: Props = $props();

  let el: HTMLDivElement | undefined = $state();
  let visible = $state(false);
  let cg: Api | undefined;

  function config(): Config {
    const interactive = !viewOnly && !!dests;
    return {
      fen,
      orientation,
      turnColor,
      lastMove,
      check: check ? turnColor : false,
      viewOnly,
      coordinates,
      animation: { enabled: ms(200) > 0, duration: ms(200) },
      highlight: { lastMove: true, check: true },
      movable: {
        free: false,
        color: interactive ? turnColor : undefined,
        dests: interactive ? dests : new Map(),
        showDests: true,
        events: { after: (orig, dest) => onmove?.(orig, dest) },
      },
      premovable: { enabled: false },
      draggable: { enabled: interactive, showGhost: true },
      selectable: { enabled: interactive },
      drawable: { enabled: true, visible: true },
      blockTouchScroll: interactive,
    };
  }

  /**
   * What the board shows. cg.set() cancels a half-made move (a selected piece),
   * so it only runs when this changes, not when a parent merely recreates equal
   * props (e.g. on every engine update or note save).
   */
  function signature(): string {
    const d = !viewOnly && dests ? [...dests].map(([k, v]) => k + v.join('')).join(',') : '';
    return [fen, orientation, turnColor, lastMove?.join(''), check, viewOnly, coordinates, d, resetToken].join('|');
  }

  let applied = '';
  $effect(() => {
    if (!el || (lazyMount && !visible)) return;
    const sig = signature();
    const cfg = config();
    if (!cg) {
      cg = Chessground(el, { ...cfg, drawable: { ...cfg.drawable, autoShapes: shapes } });
      layoutBounds(cg);
      applied = sig;
      settle(); // chessground sized its frame with transforms included: maybe mid-animation
    } else if (sig !== applied) {
      const flipped = cfg.orientation !== cg.state.orientation;
      cg.set(cfg);
      layoutBounds(cg); // flipping rebuilds chessground's DOM state, and its measurements
      if (flipped) fit();
      applied = sig;
    }
  });

  // Engine arrows and prepared-reply arrows update on their own.
  $effect(() => {
    if (!el || (lazyMount && !visible)) return;
    const s = shapes;
    cg?.setAutoShapes(s);
  });

  onDestroy(() => cg?.destroy());

  /**
   * Pieces off their squares. chessground measures the board with getBoundingClientRect,
   * which includes CSS transforms: on creation, when its frame resizes, and at the next
   * redraw after any scroll anywhere on the page (it then forgets its measurements). Rows
   * animate with transforms all the time (they fly in, and reorder with a scaling
   * `animate:flip` when explorer stats arrive), so a board measured mid-animation placed its
   * pieces for the scaled size and kept them there, since nothing resized afterwards.
   *
   * So the board's size always comes from its layout size, which transforms never change:
   * chessground's measurements are replaced by `layoutBounds`, and `fit` sizes the board from
   * the layout after every resize. Neither needs to wait for animations to end. Fitting only
   * moves the container, squares and pieces; it never rebuilds the board's DOM (that would
   * swallow a tap in progress).
   */

  /** The element's layout size (px), unaffected by transforms on its ancestors. */
  function layoutSize(node: HTMLElement): { width: number; height: number } | undefined {
    const cs = getComputedStyle(node);
    const width = parseFloat(cs.width);
    const height = parseFloat(cs.height);
    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  /** The drawn board's size for a frame, as chessground computes it: whole device pixels per 8 squares. */
  function gridSize(frame: { width: number; height: number }) {
    const dpr = window.devicePixelRatio || 1;
    const width = (Math.floor((frame.width * dpr) / 8) * 8) / dpr;
    return { width, height: width * (frame.height / frame.width) };
  }

  type Bounds = Api['state']['dom']['bounds'] & { layout?: true };

  /**
   * Replace chessground's measurements (pieces, arrows, and where a tap lands) with the
   * layout size at the board's on-screen position. Outside animations this is what
   * chessground measured itself; during one, pieces still land on their squares.
   */
  function layoutBounds(api: Api) {
    const dom = api.state.dom;
    if ((dom.bounds as Bounds).layout) return;
    let cached: DOMRectReadOnly | undefined;
    const bounds = (() => {
      if (!cached) {
        const rect = dom.elements.board.getBoundingClientRect();
        const frame = layoutSize(dom.elements.wrap);
        const grid = frame && gridSize(frame);
        cached = grid ? new DOMRectReadOnly(rect.left, rect.top, grid.width, grid.height) : rect;
      }
      return cached;
    }) as Bounds;
    bounds.clear = () => (cached = undefined);
    bounds.layout = true;
    dom.bounds = bounds;
  }

  /**
   * After a resize, on creation, and when an overlay finishes opening: fit two frames later.
   * chessground handles resizes itself (sizing the board with transforms included) in the
   * resize-observer step that follows a frame's animation callbacks, and its observer also
   * reports once right after the board is created. Fitting a frame after that makes the
   * layout size the last word.
   */
  let settling = false;
  function settle() {
    if (settling) return;
    settling = true;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        settling = false;
        fit();
      }),
    );
  }

  function fit() {
    if (!cg || !el) return;
    const state = cg.state;
    layoutBounds(cg);
    const frame = layoutSize(state.dom.elements.wrap);
    if (!frame) return; // not laid out (hidden)
    const grid = gridSize(frame);
    const container = state.dom.elements.container;
    container.style.width = `${grid.width}px`;
    container.style.height = `${grid.height}px`;
    state.dom.bounds.clear();
    renderResized(state);
    if (state.dom.elements.autoPieces) renderAutoPiecesResized(state);
    state.dom.redraw();
  }

  $effect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => settle());
    ro.observe(el);
    window.addEventListener(RELAYOUT_EVENT, settle);
    return () => {
      ro.disconnect();
      window.removeEventListener(RELAYOUT_EVENT, settle);
    };
  });

  /**
   * chessground caches the board's client rect and only clears it on scroll and
   * window resize. Rows animate and shift as moves are added, so clear it on
   * every pointer down (capture phase, before chessground reads it).
   */
  function freshBounds() {
    // Never redraw here: rebuilding the board mid-tap would swallow the tap.
    cg?.state.dom.bounds.clear();
  }
</script>

<div
  class="board-outer"
  class:interactive={!viewOnly && !!dests}
  data-testid={testid}
  data-fen={fen}
  onmousedowncapture={freshBounds}
  ontouchstartcapture={freshBounds}
>
  {#if lazyMount && !visible}
    <div class="placeholder" use:lazy={() => (visible = true)}></div>
  {/if}
  <div class="cg-host" bind:this={el}></div>
</div>

<style>
  .board-outer {
    position: relative;
    width: 100%;
    aspect-ratio: 1;
  }
  .board-outer.interactive {
    touch-action: none;
  }
  .cg-host,
  .placeholder {
    position: absolute;
    inset: 0;
  }
  .placeholder {
    background: repeating-conic-gradient(var(--board-dark, #b58863) 0 25%, var(--board-light, #f0d9b5) 0 50%) 0 0 / 25%
      25%;
    opacity: 0.35;
    border-radius: 4px;
  }
</style>
