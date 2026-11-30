<script lang="ts">
  /** Your wins, draws and losses as one bar (win | draw | loss). */
  import type { Tally } from '../core/games';

  let { tally, labels = false }: { tally: Tally; labels?: boolean } = $props();
  const pct = (n: number) => (tally.games ? (n / tally.games) * 100 : 0);
  const title = $derived(`${tally.win} won · ${tally.draw} drawn · ${tally.loss} lost`);
</script>

<div class="bar" {title} role="img" aria-label={title}>
  {#each [['win', tally.win], ['draw', tally.draw], ['loss', tally.loss]] as const as [kind, n] (kind)}
    {#if n}
      <span class="seg {kind}" style:width="{pct(n)}%">
        {#if labels && pct(n) >= 12}{Math.round(pct(n))}%{/if}
      </span>
    {/if}
  {/each}
</div>

<style>
  .bar {
    display: flex;
    height: 0.9rem;
    min-width: 4rem;
    border-radius: 999px;
    overflow: hidden;
    background: var(--border);
    font-size: 0.65rem;
    line-height: 0.9rem;
  }
  .seg {
    text-align: center;
    overflow: hidden;
    white-space: nowrap;
  }
  .win {
    background: var(--res-win);
    color: var(--res-win-fg);
  }
  .draw {
    background: var(--res-draw);
    color: var(--res-draw-fg);
  }
  .loss {
    background: var(--res-loss);
    color: var(--res-loss-fg);
  }
</style>
