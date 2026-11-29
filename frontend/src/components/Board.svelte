<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Chessground } from 'chessground';
  import { renderResized, updateBounds } from 'chessground/render';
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
      applied = sig;
      settle(); // it may have been created mid-animation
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
   * chessground measures the board with getBoundingClientRect, transforms
   * included, whenever its frame resizes. Rows resize *while* Svelte animates
   * them (explorer stats arrive and the list reorders with a scaling `flip`),
   * so a board could be measured mid-animation and keep a grid that is a few
   * pixels too small or large: pieces visibly off their squares. So after any
   * resize (and when an overlay finishes opening) wait until no animation runs
   * on this board's ancestors, then fit it again. Fitting only moves the
   * container, squares and pieces; it never rebuilds the board's DOM (that
   * would swallow a tap in progress).
   */
  let settling = false;
  function settle() {
    if (settling || !el) return;
    settling = true;
    requestAnimationFrame(async () => {
      for (let i = 0; i < 4 && el; i++) {
        const host = el;
        const running = document.getAnimations().filter((a) => {
          const target = (a.effect as KeyframeEffect | null)?.target;
          return a.playState !== 'finished' && target instanceof Element && target !== host && target.contains(host);
        });
        if (!running.length) break;
        await Promise.race([
          Promise.allSettled(running.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 1500)),
        ]);
      }
      settling = false;
      fit();
    });
  }

  function fit() {
    if (!cg) return;
    const state = cg.state;
    updateBounds(state);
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
