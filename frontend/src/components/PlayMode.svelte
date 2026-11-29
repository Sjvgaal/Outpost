<script lang="ts">
  import type { Key } from 'chessground/types';
  import type { Position } from 'chessops/chess';
  import Board from './Board.svelte';
  import EngineLines from './EngineLines.svelte';
  import type { CourseSession } from '../lib/course-session.svelte';
  import { arrow, boardState, uciFromBoard, uciSquares } from '../lib/board-state';
  import { prefs } from '../lib/prefs.svelte';
  import { toasts } from '../lib/toast.svelte';
  import { addLine, newId, nowIso } from '../core/course';
  import { positionFromFen, positionKey } from '../core/fen-key';
  import { formatSanLine, moveFromUci, playLegal, plyOf } from '../core/moves';
  import {
    findMistakes,
    gameEnd,
    sampleExplorerMove,
    type GameEnd,
    type Mistake,
    type OpponentStyle,
  } from '../core/play';
  import { addLine as addTreeLine, createTree, toPgn } from '../core/analysis-tree';
  import { engine, type Analysis } from '../engine/manager.svelte';
  import { formatScore, scoreValue } from '../engine/uci';
  import { explorer } from '../explorer/client.svelte';
  import { makeFen } from 'chessops/fen';

  interface Props {
    session: CourseSession;
    /** The last book position (full FEN). */
    startFen: string;
    /** Moves from that position to where the game starts. */
    line: string[];
    /** Open the finished game in Analyse mode. */
    onanalyse: (startFen: string, line: string[]) => void;
  }
  let { session, startFen, line, onanalyse }: Props = $props();

  const fenOf = (p: Position) => makeFen(p.toSetup());

  // The game starts where the row board was.
  const gameStart = $derived.by(() => {
    let p: Position = positionFromFen(startFen);
    for (const uci of line) {
      const m = moveFromUci(p, uci);
      if (!m) break;
      p = playLegal(p, m).pos;
    }
    return p;
  });

  // ---------------------------------------------------------------- setup
  let phase = $state<'setup' | 'playing' | 'over'>('setup');
  // svelte-ignore state_referenced_locally
  let userSide = $state<'white' | 'black'>(session.course.side);
  let elo = $state(prefs.value.playElo);
  let moveMs = $state(prefs.value.playMoveMs);
  let style = $state<OpponentStyle>(prefs.value.playStyle);
  let minGames = $state(prefs.value.playMinGames);

  // ---------------------------------------------------------------- game
  let positions = $state.raw<Position[]>([]);
  let ucis = $state.raw<string[]>([]);
  let sans = $state.raw<string[]>([]);
  let humanPhase = $state(true);
  let thinking = $state(false);
  let hints = $state(0);
  let hintUci = $state<string | undefined>();
  let end = $state<GameEnd | undefined>();
  let flipped = $state(false);
  let token = 0;

  const pos = $derived(positions.at(-1) ?? gameStart);
  const startPly = $derived(plyOf(gameStart));
  const myTurn = $derived(phase === 'playing' && !thinking && pos.turn === userSide);
  const orientation = $derived(flipped ? (userSide === 'white' ? 'black' : 'white') : userSide);

  // After the game: browse the moves.
  let viewIndex = $state<number | undefined>();
  const shown = $derived(phase === 'over' && viewIndex !== undefined ? (positions[viewIndex] ?? pos) : pos);
  const board = $derived(boardState(positionKey(shown), shown));
  const shownLast = $derived(phase === 'over' && viewIndex !== undefined ? ucis[viewIndex - 1] : ucis.at(-1));

  function counts(list: Position[]): Map<string, number> {
    // A throwaway local, not reactive state.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const m = new Map<string, number>();
    for (const p of [gameStart, ...list]) {
      const k = positionKey(p);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }

  function start() {
    prefs.set('playElo', elo);
    prefs.set('playMoveMs', moveMs);
    prefs.set('playStyle', style);
    prefs.set('playMinGames', minGames);
    positions = [];
    ucis = [];
    sans = [];
    hints = 0;
    end = undefined;
    humanPhase = style === 'human';
    phase = 'playing';
    if (gameStart.turn !== userSide) void opponentMove();
  }

  function push(uci: string): boolean {
    const m = moveFromUci(pos, uci);
    if (!m) return false;
    const r = playLegal(pos, m);
    positions = [...positions, r.pos];
    ucis = [...ucis, r.played.uci];
    sans = [...sans, r.played.san];
    hintUci = undefined;
    const e = gameEnd(r.pos, counts(positions), r.played.to);
    if (e) finish(e);
    return true;
  }

  function onmove(orig: Key, dest: Key) {
    if (!myTurn) return;
    const uci = uciFromBoard(pos, orig, dest);
    if (!uci || !push(uci)) return;
    if (phase === 'playing') void opponentMove();
  }

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function opponentMove() {
    const my = ++token;
    thinking = true;
    const fen = fenOf(pos);
    let uci: string | undefined;
    if (humanPhase) {
      const data = await explorer.get(positionKey(pos), $state.snapshot(session.course.settings));
      uci = sampleExplorerMove(data, minGames, Math.random());
      if (uci) await sleep(Math.min(600, moveMs));
      else humanPhase = false;
    }
    if (!uci) uci = (await engine.bestMove(fen, { elo, movetimeMs: moveMs })) ?? undefined;
    if (my !== token || phase !== 'playing') return;
    thinking = false;
    if (uci) push(uci);
    else if (engine.status === 'error') toasts.error('The engine could not be started on this device.');
  }

  function takeback() {
    token++;
    thinking = false;
    let n = positions.length;
    if (n === 0) return;
    // Remove the opponent's reply (if any) and my last move.
    const lastMover = (startPly + n - 1) % 2 === 0 ? 'white' : 'black';
    n -= lastMover === userSide ? 1 : 2;
    n = Math.max(0, n);
    positions = positions.slice(0, n);
    ucis = ucis.slice(0, n);
    sans = sans.slice(0, n);
    hintUci = undefined;
    if (pos.turn !== userSide) void opponentMove();
  }

  async function hint() {
    hints++;
    const uci = await engine.bestMove(fenOf(pos), { elo: 3190, movetimeMs: 700 });
    if (uci && phase === 'playing') hintUci = uci;
  }

  async function offerDraw() {
    const line = await engine.evaluate(fenOf(pos), 12);
    const forEngine = line ? scoreValue(line) * (userSide === 'white' ? -1 : 1) : 0;
    if (forEngine <= 30) finish({ result: '1/2-1/2', reason: 'agreement' });
    else toasts.show('The computer declines the draw.');
  }

  function resign() {
    finish({ result: userSide === 'white' ? '0-1' : '1-0', reason: 'resignation' });
  }

  // ---------------------------------------------------------------- after the game
  let mistakes = $state<Mistake[] | undefined>();
  let checking = $state(0);
  let showEval = $state(false);
  let evalAnalysis = $state<Analysis | undefined>();

  function finish(e: GameEnd) {
    token++;
    thinking = false;
    end = e;
    phase = 'over';
    viewIndex = positions.length;
    void blunderCheck();
  }

  async function blunderCheck() {
    const all = [gameStart, ...positions];
    const evals: number[] = [];
    mistakes = undefined;
    for (let i = 0; i < all.length; i++) {
      checking = i + 1;
      const p = all[i]!;
      if (p.isCheckmate()) evals.push(p.turn === 'white' ? -10000 : 10000);
      else if (p.isStalemate() || p.isInsufficientMaterial()) evals.push(0);
      else {
        const l = await engine.evaluate(fenOf(p), 11);
        evals.push(l ? scoreValue(l) : 0);
      }
      if (phase !== 'over') return;
    }
    mistakes = findMistakes(evals, gameStart.turn, userSide);
    checking = 0;
  }

  $effect(() => {
    if (!showEval || phase !== 'over') {
      evalAnalysis = undefined;
      return;
    }
    const h = engine.analyse('analyse', fenOf(shown), { multiPv: 1 }, (a) => (evalAnalysis = a));
    return () => h.stop();
  });

  const bookKey = $derived(positionKey(positionFromFen(startFen)));
  const inBook = $derived.by(() => {
    void session.rev;
    return session.book.has(bookKey);
  });

  function saveGame() {
    const tree = createTree(startFen);
    addTreeLine(tree, tree.root, [...line, ...ucis]);
    const opp = `Stockfish ~${elo}`;
    const pgn = toPgn(tree, {
      Event: 'chessrep: Play vs computer',
      White: userSide === 'white' ? 'Me' : opp,
      Black: userSide === 'black' ? 'Me' : opp,
      Result: end?.result ?? '*',
    });
    const ts = nowIso();
    const title = `Game vs computer (~${elo}) · ${end?.result ?? '*'}`;
    session.mutate((c) => {
      c.analyses.push({ id: newId(), fromKey: bookKey, title, pgn, createdAt: ts, updatedAt: ts });
      c.updatedAt = ts;
    });
    toasts.show('Game saved as an analysis on the position where it left the book');
  }

  function addMyMoves() {
    const upto = viewIndex ?? positions.length;
    const results = session.mutate((c) => addLine(c, bookKey, [...line, ...ucis.slice(0, upto)]));
    const n = results.filter((r) => r.created).length;
    toasts.show(n ? `Added ${n} move${n === 1 ? '' : 's'} to the course` : 'These moves are already in the course');
  }

  const eloLabel = (e: number) => (e >= 1320 ? `~${e} (UCI_Elo)` : `~${e} (skill level)`);
  const reasonText = (e: GameEnd) =>
    e.result === '1/2-1/2' ? `Draw by ${e.reason}` : `${e.result === '1-0' ? 'White' : 'Black'} wins by ${e.reason}`;
  const myResult = (e: GameEnd) =>
    e.result === '1/2-1/2' ? 'Draw' : (e.result === '1-0') === (userSide === 'white') ? 'You won' : 'You lost';
</script>

<div class="play" data-testid="play-mode">
  <div class="left">
    <div class="board">
      <Board
        fen={board.fen}
        {orientation}
        turnColor={board.turnColor}
        dests={myTurn ? board.dests : undefined}
        check={board.check}
        lastMove={uciSquares(shownLast)}
        shapes={hintUci ? [arrow(hintUci, 'blue')] : []}
        {onmove}
        lazyMount={false}
        coordinates
        testid="play-board"
      />
    </div>
    {#if phase === 'playing'}
      <div class="controls">
        <button onclick={takeback} disabled={positions.length === 0} data-testid="takeback">↶ Takeback</button>
        <button onclick={hint} disabled={!myTurn} data-testid="hint">Hint{hints ? ` (${hints})` : ''}</button>
        <button onclick={offerDraw} disabled={!myTurn}>Offer draw</button>
        <button class="danger" onclick={resign} data-testid="resign">Resign</button>
        <button class="icon" onclick={() => (flipped = !flipped)} aria-label="Flip board">⇅</button>
      </div>
    {/if}
  </div>

  <div class="right">
    {#if phase === 'setup'}
      <section class="setup" data-testid="play-setup">
        <fieldset>
          <legend>I play</legend>
          <label><input type="radio" bind:group={userSide} value="white" /> White</label>
          <label><input type="radio" bind:group={userSide} value="black" /> Black</label>
        </fieldset>
        <label class="field">
          <span>Opponent strength: <strong>{eloLabel(elo)}</strong></span>
          <input type="range" min="800" max="3000" step="50" bind:value={elo} data-testid="play-elo" />
        </label>
        <label class="field">
          <span>Time per move</span>
          <select bind:value={moveMs}>
            <option value={300}>0.3 s</option>
            <option value={1000}>1 s</option>
            <option value={2000}>2 s</option>
            <option value={5000}>5 s</option>
          </select>
        </label>
        <fieldset>
          <legend>Opponent style</legend>
          <label>
            <input type="radio" bind:group={style} value="human" /> Human-like, then engine
          </label>
          <label><input type="radio" bind:group={style} value="engine" /> Engine from the first move</label>
        </fieldset>
        {#if style === 'human'}
          <label class="field">
            <span>Play popular explorer moves while the position has at least</span>
            <span class="inline"><input type="number" min="1" max="100000" bind:value={minGames} /> games</span>
          </label>
        {/if}
        <button class="primary" onclick={start} data-testid="play-start">Start game</button>
      </section>
    {:else}
      <section>
        <div class="status" data-testid="play-status">
          {#if phase === 'over' && end}
            <strong>{myResult(end)}</strong> · {reasonText(end)}
          {:else if thinking}
            {humanPhase ? 'Opponent is choosing a popular move…' : 'Stockfish is thinking…'}
          {:else}
            Your move
          {/if}
        </div>
        {#if phase === 'playing'}
          <p class="muted small">
            {humanPhase ? 'Opponent: human-like (explorer)' : `Opponent: Stockfish ${eloLabel(elo)}`} · evaluation hidden
            during play
          </p>
        {/if}
        <ol class="moves" data-testid="play-moves">
          {#each sans as san, i (i)}
            <li>
              <button
                class="mv"
                class:sel={phase === 'over' && viewIndex === i + 1}
                class:bad={mistakes?.some((m) => m.index === i)}
                disabled={phase !== 'over'}
                onclick={() => (viewIndex = i + 1)}
              >
                {formatSanLine([san], startPly + i)}
              </button>
            </li>
          {/each}
        </ol>
      </section>

      {#if phase === 'over' && end}
        <section>
          <h3>Blunder check</h3>
          {#if checking}
            <p class="muted small">Checking move {checking} of {positions.length + 1}…</p>
          {:else if mistakes && mistakes.length === 0}
            <p class="small" data-testid="no-mistakes">No big drops in evaluation for your moves.</p>
          {:else if mistakes}
            <ul class="mistakes" data-testid="mistakes">
              {#each mistakes as m (m.index)}
                <li>
                  <button class="small" onclick={() => (viewIndex = m.index + 1)}>
                    {formatSanLine([sans[m.index]!], startPly + m.index)}?
                  </button>
                  <span class="muted">
                    {formatScore({ cp: m.before })} → {formatScore({ cp: m.after })} (your view)
                  </span>
                </li>
              {/each}
            </ul>
          {/if}
          <label class="toggle"><input type="checkbox" bind:checked={showEval} /> Show evaluation</label>
          {#if showEval}
            <EngineLines analysis={evalAnalysis} fen={fenOf(shown)} engineName={engine.flavor} />
          {/if}
        </section>
        <div class="actions">
          <button class="primary" onclick={() => onanalyse(startFen, [...line, ...ucis])} data-testid="analyse-game">
            Analyse this game
          </button>
          <button onclick={saveGame} disabled={!inBook}>Save game</button>
          <button
            onclick={addMyMoves}
            disabled={!inBook || !ucis.length}
            title="Up to the selected move"
            data-testid="add-my-moves"
          >
            Add moves to course (up to {viewIndex
              ? formatSanLine([sans[viewIndex - 1] ?? ''], startPly + viewIndex - 1)
              : 'start'})
          </button>
          <button onclick={() => (phase = 'setup')}>New game</button>
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .play {
    display: grid;
    grid-template-columns: minmax(300px, min(62vh, 640px)) minmax(0, 1fr);
    gap: 1rem;
    padding: 1rem;
    align-items: start;
  }
  @media (max-width: 900px), (orientation: portrait) {
    .play {
      grid-template-columns: minmax(0, 1fr);
    }
    .left {
      max-width: 560px;
      width: 100%;
      margin: 0 auto;
    }
  }
  .left,
  .right,
  section {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  .right {
    gap: 1rem;
  }
  .controls,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    justify-content: center;
  }
  .actions {
    justify-content: flex-start;
  }
  .setup fieldset {
    border: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .setup legend {
    margin-bottom: 0.3rem;
    font-weight: 600;
  }
  .setup label:not(.field) {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    min-height: 40px;
  }
  .inline {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .inline input {
    width: 7rem;
  }
  input[type='range'] {
    width: 100%;
  }
  .status {
    font-size: 1.05rem;
  }
  .moves {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.15rem;
  }
  .mv {
    min-height: 32px;
    padding: 0 0.4rem;
    border: none;
    background: var(--card);
    font-size: 0.9rem;
  }
  .mv:disabled {
    opacity: 1;
    cursor: default;
  }
  .mv.sel {
    background: var(--accent);
    color: #fff;
  }
  .mv.bad {
    color: var(--danger);
    font-weight: 650;
  }
  .mistakes {
    margin: 0;
    padding-left: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  h3 {
    margin: 0;
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85rem;
    margin: 0;
  }
  .toggle {
    display: flex;
    gap: 0.4rem;
    align-items: center;
  }
</style>
