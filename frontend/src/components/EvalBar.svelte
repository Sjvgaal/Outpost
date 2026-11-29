<script lang="ts">
  import { formatScore, whiteWinShare } from '../engine/uci';
  import type { Analysis } from '../engine/manager.svelte';

  interface Props {
    analysis: Analysis | undefined;
    /** FEN the bar is for (an analysis of another position is ignored). */
    fen: string;
    orientation: 'white' | 'black';
  }
  let { analysis, fen, orientation }: Props = $props();

  const top = $derived(analysis && analysis.fen === fen ? analysis.lines[0] : undefined);
  const share = $derived(top ? whiteWinShare(top) : 0.5);
</script>

<!-- Vertical evaluation bar beside a board; White's share grows from White's side of the board. -->
<div
  class="eval-bar"
  class:flipped={orientation === 'black'}
  role="img"
  aria-label={top ? `Evaluation ${formatScore(top)}` : 'Evaluation pending'}
  data-testid="eval-bar"
>
  <div class="white" style:height="{share * 100}%"></div>
</div>

<style>
  .eval-bar {
    width: 10px;
    flex-shrink: 0;
    align-self: stretch;
    display: flex;
    flex-direction: column-reverse;
    border-radius: 4px;
    overflow: hidden;
    background: var(--wdl-black);
    border: 1px solid var(--border-strong);
  }
  .eval-bar.flipped {
    flex-direction: column;
  }
  .white {
    background: var(--wdl-white);
    transition: height 0.3s ease;
  }
  @media (prefers-reduced-motion: reduce) {
    .white {
      transition: none;
    }
  }
</style>
