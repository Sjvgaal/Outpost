<script lang="ts" module>
  /**
   * The analysis in progress, kept while you visit other pages (until the app reloads). Read
   * only when the board mounts, so a plain object, not state.
   */
  const kept: { pgn?: string } = {};
</script>

<script lang="ts">
  /**
   * A free analysis board (#/analysis): move tree, engine, explorer, and your results from your
   * own games in every position (as in the opening tree). The line on the board can be saved as
   * an over-the-board game.
   */
  import AnalyseMode from '../components/AnalyseMode.svelte';
  import OtbGameDialog from '../components/OtbGameDialog.svelte';
  import { INITIAL_FEN } from 'chessops/fen';
  import { libraryHref } from '../lib/router.svelte';
  import { prefs } from '../lib/prefs.svelte';
  import { groupEvents, NO_EVENT, otbAccountIds } from '../core/games';
  import type { GameTree } from '../core/tree';
  import type { Side } from '../core/types';
  import { myGames } from '../games/my-games.svelte';
  import { myTree } from '../games/trees';

  let board = $state(0);

  function newAnalysis() {
    kept.pgn = undefined;
    board++;
  }

  // Your games' trees, with the My games filters.
  let myTrees = $state.raw<Partial<Record<Side, GameTree>>>({});
  $effect(() => {
    // The filters and your games: rebuild when they change.
    void [prefs.value.gamesSpeeds, prefs.value.gamesRatedOnly, prefs.value.gamesPeriod, prefs.value.gamesFrom];
    void [prefs.value.gamesSource, myGames.version];
    let cancelled = false;
    void Promise.all([myTree('white', () => cancelled), myTree('black', () => cancelled)]).then(([white, black]) => {
      if (!cancelled) myTrees = { white, black };
    });
    return () => {
      cancelled = true;
    };
  });

  // Saving the line as an over-the-board game.
  let otbOpen = $state(false);
  let otbSans = $state.raw<string[]>([]);
  let otbColor = $state<Side>('white');
  let events = $state.raw<string[]>([]);
  function saveAsOtb(line: string[], side: Side) {
    otbSans = line;
    otbColor = side;
    otbOpen = true;
    void Promise.all([myGames.all(), myGames.accounts()]).then(([games, accounts]) => {
      const otb = otbAccountIds(accounts);
      events = groupEvents(games.filter((g) => otb.has(g.accountId)))
        .map((e) => e.event)
        .filter((e) => e !== NO_EVENT);
    });
  }
</script>

<header class="a-header">
  <a class="button icon" href={libraryHref()} aria-label="Library">←</a>
  <h1>Analysis board</h1>
  <span class="spacer"></span>
  <button onclick={newAnalysis} data-testid="analysis-new">New analysis</button>
</header>

<main class="analysis" data-testid="analysis-page">
  {#key board}
    <AnalyseMode
      startFen={INITIAL_FEN}
      orientation="white"
      pgn={kept.pgn}
      openAtEnd
      {myTrees}
      onchange={(p) => (kept.pgn = p)}
    >
      {#snippet extra({ line, side })}
        <button onclick={() => saveAsOtb(line, side)} disabled={!line.length} data-testid="analysis-save-otb">
          Save as OTB game
        </button>
      {/snippet}
    </AnalyseMode>
  {/key}
</main>

<OtbGameDialog bind:open={otbOpen} initialSans={otbSans} initialColor={otbColor} {events} />

<style>
  .a-header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    max-width: 80rem;
    margin: 0 auto;
    padding: max(1rem, env(safe-area-inset-top)) 1rem 0;
  }
  h1 {
    margin: 0;
    font-size: 1.6rem;
  }
  .spacer {
    flex: 1;
  }
  .analysis {
    max-width: 80rem;
    margin: 0 auto 3rem;
  }
</style>
