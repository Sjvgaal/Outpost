<script lang="ts">
  import type { ExplorerDb } from '../core/types';
  import type { Wdl } from '../core/explorer';
  import type { Tally } from '../core/games';

  interface Props {
    /** Explorer results for this move (white / draws / black), shown as percentages. */
    stats?: (Wdl & { total: number }) | undefined;
    /** Games from the anchor position, for the move's share. */
    anchorTotal?: number | undefined;
    db?: ExplorerDb | undefined;
    /** Your own games with this move: counts. */
    mine?: Tally | undefined;
    /** Labels beside the bars (narrow rail) or above them (full board width). */
    labels?: 'side' | 'above';
  }
  let { stats, anchorTotal, db, mine, labels = 'side' }: Props = $props();

  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
  /** Only label a segment when it is wide enough to hold the text. */
  const fits = (n: number, d: number) => d > 0 && n / d >= 0.12;

  const dbName = $derived(db === 'masters' ? 'Masters' : 'Lichess');
  const share = $derived(stats && anchorTotal ? `${pct(stats.total, anchorTotal)}%` : '');
  const total = $derived(stats ? stats.white + stats.draws + stats.black : 0);
</script>

{#if (stats && total > 0) || mine}
  <div class="bars" class:above={labels === 'above'}>
    {#if stats && total > 0}
      <div
        class="bar-row"
        data-testid="row-stats"
        title="{dbName}: {stats.total.toLocaleString()} games{share ? ` (${share} of games here)` : ''}"
      >
        <span class="label">
          <span>{dbName}{share ? ` · ${share}` : ''}</span>
          {#if labels === 'above'}<span class="legend">White · draw · Black</span>{/if}
        </span>
        <span
          class="bar"
          role="img"
          aria-label="{dbName}: White {pct(stats.white, total)}%, draws {pct(stats.draws, total)}%, Black {pct(
            stats.black,
            total,
          )}%"
        >
          <span class="seg w" style:flex-grow={stats.white}>
            {fits(stats.white, total) ? `${pct(stats.white, total)}%` : ''}
          </span>
          <span class="seg d" style:flex-grow={stats.draws}>
            {fits(stats.draws, total) ? `${pct(stats.draws, total)}%` : ''}
          </span>
          <span class="seg b" style:flex-grow={stats.black}>
            {fits(stats.black, total) ? `${pct(stats.black, total)}%` : ''}
          </span>
        </span>
      </div>
    {/if}
    {#if mine && mine.games > 0}
      <div class="bar-row" data-testid="row-mine" title="Your games: {mine.games}">
        <span class="label">
          <span>You · {mine.games}</span>
          {#if labels === 'above'}<span class="legend">won · drawn · lost</span>{/if}
        </span>
        <span class="bar" role="img" aria-label="Your games: {mine.win} won, {mine.draw} drawn, {mine.loss} lost">
          <span class="seg win" style:flex-grow={mine.win}>{fits(mine.win, mine.games) ? mine.win : ''}</span>
          <span class="seg draw" style:flex-grow={mine.draw}>{fits(mine.draw, mine.games) ? mine.draw : ''}</span>
          <span class="seg loss" style:flex-grow={mine.loss}>{fits(mine.loss, mine.games) ? mine.loss : ''}</span>
        </span>
      </div>
    {/if}
  </div>
{/if}

<style>
  .bars {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 0.45rem 0.6rem;
    align-items: center;
    font-size: 0.75rem;
    color: var(--muted);
  }
  /* Both bars share the grid's second column, so they always have the same width. */
  .bar-row {
    display: contents;
  }
  .label {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    white-space: nowrap;
  }
  .above {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.2rem;
  }
  .above .bar-row + .bar-row .label {
    margin-top: 0.4rem;
  }
  .legend {
    opacity: 0.85;
  }
  .bar {
    display: flex;
    height: 1.25rem;
    border: 1px solid var(--border-strong);
    border-radius: 5px;
    overflow: hidden;
  }
  .seg {
    flex-basis: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    white-space: nowrap;
    font-size: 0.7rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .w {
    background: var(--wdl-white);
    color: var(--wdl-white-fg);
  }
  .d {
    background: var(--wdl-draw);
    color: var(--wdl-draw-fg);
  }
  .b {
    background: var(--wdl-black);
    color: var(--wdl-black-fg);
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
