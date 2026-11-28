<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Chessground } from 'chessground';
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
      applied = sig;
    } else if (sig !== applied) {
      cg.set(cfg);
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
   * Redraw if the board was laid out at the wrong size: chessground sizes its
   * container from the frame's on-screen size, transforms included, so a board
   * created during a scale animation comes out too small. Only called when an
   * animation ends, never mid-tap (a redraw rebuilds the board's DOM).
   */
  function relayout() {
    if (!cg) return;
    const { wrap, container, board } = cg.state.dom.elements;
    const frame = wrap.getBoundingClientRect().width;
    const drawn = container.getBoundingClientRect().width;
    const cached = cg.state.dom.bounds().width;
    // chessground floors the container to a multiple of 8 device pixels.
    if (Math.abs(frame - drawn) < 8 && Math.abs(cached - board.getBoundingClientRect().width) < 0.5) return;
    cg.redrawAll();
  }

  $effect(() => {
    window.addEventListener(RELAYOUT_EVENT, relayout);
    return () => window.removeEventListener(RELAYOUT_EVENT, relayout);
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
    background: repeating-conic-gradient(#b58863 0 25%, #f0d9b5 0 50%) 0 0 / 25% 25%;
    opacity: 0.35;
    border-radius: 4px;
  }
</style>
