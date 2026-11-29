<script lang="ts">
  import { positionFromFen } from '../core/fen-key';
  import { formatSanLine, moveFromUci, playLegal, plyOf } from '../core/moves';
  import { formatScore, whiteWinShare, type EngineLine } from '../engine/uci';
  import { engine, type Analysis } from '../engine/manager.svelte';

  interface Props {
    analysis: Analysis | undefined;
    /** FEN the analysis is for (lines are ignored if it does not match). */
    fen: string;
    /** Max moves shown per line. */
    maxMoves?: number;
    loading?: boolean;
    engineName?: string;
    onplay?: (ucis: string[]) => void;
    showBar?: boolean;
    /** Without the box (inside a row's side rail or board column). */
    plain?: boolean;
  }
  let {
    analysis,
    fen,
    maxMoves = 8,
    loading = false,
    engineName = '',
    onplay,
    showBar = true,
    plain = false,
  }: Props = $props();

  const current = $derived(analysis && analysis.fen === fen ? analysis : undefined);

  function sanLine(line: EngineLine): { text: string; ucis: string[] } {
    let pos = positionFromFen(fen);
    const startPly = plyOf(pos);
    const sans: string[] = [];
    const ucis: string[] = [];
    for (const uci of line.pv.slice(0, maxMoves)) {
      const move = moveFromUci(pos, uci);
      if (!move) break;
      const r = playLegal(pos, move);
      sans.push(r.played.san);
      ucis.push(r.played.uci);
      pos = r.pos;
    }
    return { text: formatSanLine(sans, startPly), ucis };
  }

  const top = $derived(current?.lines[0]);
  const share = $derived(top ? whiteWinShare(top) : 0.5);
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="engine" class:plain onclick={(e) => e.stopPropagation()} data-testid="engine-lines">
  {#if showBar}
    <div class="bar" title="Evaluation" aria-hidden="true">
      <div class="white" style:width="{share * 100}%"></div>
    </div>
  {/if}
  <div class="meta">
    {#if top}
      <strong class="score" data-testid="engine-score">{formatScore(top)}</strong>
      <span>depth {current!.depth}</span>
      <span class="src">{current!.source === 'cloud' ? 'Lichess cloud' : engineName}</span>
      {#if current!.nps}<span class="src">{Math.round(current!.nps / 1000)} kn/s</span>{/if}
    {:else}
      <span class="muted" data-testid="engine-status">
        {engine.status === 'error'
          ? 'The engine could not be started on this device.'
          : loading
            ? 'Loading engine…'
            : 'Analysing…'}
      </span>
    {/if}
  </div>
  {#if current}
    <ol class="lines">
      {#each current.lines as line (line.multipv)}
        {@const l = sanLine(line)}
        <li>
          <button class="line" onclick={() => onplay?.(l.ucis)} disabled={!onplay} title="Play this line">
            <span class="ls">{formatScore(line)}</span>
            <span class="lm">{l.text}</span>
          </button>
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .engine {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 0.5rem 0.6rem;
    background: var(--bg);
    cursor: default;
  }
  .engine.plain {
    border: 0;
    padding: 0;
    background: none;
  }
  .plain .line {
    padding-left: 0;
  }
  .bar {
    height: 8px;
    border-radius: 4px;
    background: var(--wdl-black);
    overflow: hidden;
  }
  .white {
    height: 100%;
    background: var(--wdl-white);
    transition: width 0.3s ease;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.6rem;
    align-items: baseline;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .meta > * {
    white-space: nowrap;
  }
  .score {
    font-size: 1rem;
    color: var(--fg);
  }
  .muted {
    color: var(--muted);
  }
  .lines {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .line {
    display: flex;
    gap: 0.5rem;
    width: 100%;
    min-height: 36px;
    padding: 0.2rem 0.4rem;
    justify-content: flex-start;
    border: none;
    background: transparent;
    text-align: left;
    font-size: 0.85rem;
  }
  .line:disabled {
    opacity: 1;
    cursor: default;
  }
  .ls {
    font-weight: 650;
    min-width: 3.4rem;
  }
  .lm {
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
