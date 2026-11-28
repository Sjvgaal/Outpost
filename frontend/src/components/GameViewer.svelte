<script lang="ts">
  import Board from './Board.svelte';
  import EngineLines from './EngineLines.svelte';
  import NoteEditor from './NoteEditor.svelte';
  import type { CourseSession } from '../lib/course-session.svelte';
  import { boardState, uciSquares } from '../lib/board-state';
  import { renderMarkdown } from '../lib/markdown';
  import { toasts } from '../lib/toast.svelte';
  import { storage } from '../storage';
  import { replayGame, type GameCheck } from '../core/games';
  import { positionFromFen, positionKey } from '../core/fen-key';
  import { formatSanLine } from '../core/moves';
  import { setPositionNote } from '../core/course';
  import { engine, type Analysis } from '../engine/manager.svelte';

  interface Props {
    check: GameCheck;
    /** The course the game is compared with (for book marks and copying notes). */
    session?: CourseSession;
    /** Continue in Analyse mode from the given ply. */
    onanalyse?: (ply: number) => void;
  }
  let { check, session, onanalyse }: Props = $props();

  const game = $derived(check.game);
  const replay = $derived(replayGame(game));
  const sans = $derived(game.moves ? game.moves.split(' ').slice(0, replay.ucis.length) : []);
  /** Ply shown on the board: 0 = start, n = after n moves. Opens where the game left the book. */
  // svelte-ignore state_referenced_locally
  let ply = $state(check.left ? check.left.ply + 1 : check.endOfBook ? check.endOfBook.ply : 0);

  const fen = $derived(replay.fens[ply]!);
  const key = $derived(positionKey(positionFromFen(fen)));
  const board = $derived(boardState(key));

  // Your notes on this game's positions.
  let notes = $state<Record<string, string>>({});
  $effect(() => {
    const id = game.id;
    void storage.getGameNotes(id).then((n) => (notes = n));
  });
  async function saveNote(text: string) {
    await storage.setGameNote(game.id, key, text);
    notes = await storage.getGameNotes(game.id);
  }

  const inBook = $derived.by(() => {
    if (!session) return false;
    void session.rev;
    return session.book.has(key);
  });
  const courseNote = $derived.by(() => {
    if (!session) return '';
    void session.rev;
    return session.course.positions[key]?.note ?? '';
  });

  function copyToCourse() {
    const mine = notes[key];
    if (!session || !mine) return;
    const merged = courseNote ? `${courseNote}\n\n${mine}` : mine;
    session.mutate((c) => setPositionNote(c, key, merged));
    toasts.show('Copied into the course');
  }

  // Engine
  let engineOn = $state(false);
  let analysis = $state<Analysis | undefined>();
  $effect(() => {
    if (!engineOn) {
      analysis = undefined;
      return;
    }
    const h = engine.analyse('analyse', fen, { multiPv: 2 }, (a) => (analysis = a));
    return () => h.stop();
  });

  const go = (p: number) => (ply = Math.max(0, Math.min(replay.ucis.length, p)));
  function onkeydown(e: KeyboardEvent) {
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    const moves: Record<string, number> = { ArrowLeft: ply - 1, ArrowRight: ply + 1, Home: 0, End: replay.ucis.length };
    if (e.key in moves) {
      go(moves[e.key]!);
      e.preventDefault();
    }
  }

  const leftAt = $derived(check.left?.ply);
  const bookUntil = $derived(check.rootPly === undefined ? -1 : check.rootPly + check.bookPlies);
  const opponent = $derived(game.myColor === 'white' ? game.black : game.white);
</script>

<svelte:window {onkeydown} />

<div class="viewer" data-testid="game-viewer">
  <div class="left">
    <Board
      {fen}
      orientation={game.myColor}
      turnColor={board.turnColor}
      check={board.check}
      lastMove={uciSquares(replay.ucis[ply - 1])}
      viewOnly
      lazyMount={false}
      coordinates
      testid="viewer-board"
    />
    <div class="nav">
      <button class="icon" onclick={() => go(0)} aria-label="Start">⏮</button>
      <button class="icon" onclick={() => go(ply - 1)} aria-label="Back" data-testid="viewer-back">◀</button>
      <button class="icon" onclick={() => go(ply + 1)} aria-label="Forward" data-testid="viewer-forward">▶</button>
      <button class="icon" onclick={() => go(replay.ucis.length)} aria-label="End">⏭</button>
    </div>
  </div>

  <div class="right">
    <header>
      <strong>vs {opponent.name}{opponent.rating ? ` (${opponent.rating})` : ''}</strong>
      <span class="muted small">
        {new Date(game.playedAt).toLocaleDateString()} · {game.speed} · {check.outcome}
        {#if game.url}· <a href={game.url} target="_blank" rel="noopener">open ↗</a>{/if}
      </span>
    </header>

    <ol class="moves" data-testid="viewer-moves">
      {#each sans as san, i (i)}
        <li>
          <button
            class="mv"
            class:cur={ply === i + 1}
            class:book={i < bookUntil}
            class:left={i === leftAt}
            onclick={() => go(i + 1)}
            title={i === leftAt ? `Left the book (${check.left?.by === 'me' ? 'you' : 'opponent'})` : ''}
          >
            {formatSanLine([san], i)}{#if notes[positionKey(positionFromFen(replay.fens[i + 1]!))]}<span
                class="dot"
                aria-label="has a note"
              ></span>{/if}
          </button>
        </li>
      {/each}
    </ol>
    {#if check.left}
      <p class="small">
        Left the book at <strong>{formatSanLine([check.left.san], check.left.ply)}</strong>
        ({check.left.by === 'me' ? 'you' : 'your opponent'}); your repertoire has {check.left.expected.join(', ')}.
      </p>
    {/if}

    <label class="toggle small"><input type="checkbox" bind:checked={engineOn} /> Engine</label>
    {#if engineOn}
      <EngineLines {analysis} {fen} engineName={engine.flavor} />
    {/if}

    <NoteEditor
      label="My note on this position (this game)"
      value={notes[key] ?? ''}
      placeholder="What happened here? What should I remember?"
      onsave={saveNote}
      testid="game-note"
    />

    {#if session}
      {#if inBook}
        <section class="course-note">
          <span class="label">Course note</span>
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised in renderMarkdown -->
          {#if courseNote}<div class="md">{@html renderMarkdown(courseNote)}</div>{:else}<p class="muted small">
              No course note for this position.
            </p>{/if}
          <button class="small" onclick={copyToCourse} disabled={!notes[key]} data-testid="copy-to-course">
            Copy my note into the course
          </button>
        </section>
      {:else}
        <p class="muted small">This position is not in the course.</p>
      {/if}
    {/if}

    {#if onanalyse}
      <button onclick={() => onanalyse(ply)}>Analyse from here</button>
    {/if}
  </div>
</div>

<style>
  .viewer {
    display: grid;
    grid-template-columns: minmax(300px, min(62vh, 600px)) minmax(0, 1fr);
    gap: 1rem;
    padding: 1rem;
    align-items: start;
  }
  @media (max-width: 900px), (orientation: portrait) {
    .viewer {
      grid-template-columns: minmax(0, 1fr);
    }
    .left {
      max-width: 520px;
      width: 100%;
      margin: 0 auto;
    }
  }
  .left,
  .right {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    min-width: 0;
  }
  .nav {
    display: flex;
    justify-content: center;
    gap: 0.35rem;
  }
  header {
    display: flex;
    flex-direction: column;
  }
  .muted {
    color: var(--muted);
    margin: 0;
  }
  .small {
    font-size: 0.85rem;
  }
  .moves {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.15rem;
    max-height: 12rem;
    overflow: auto;
  }
  .mv {
    min-height: 30px;
    padding: 0 0.4rem;
    border: none;
    background: var(--card);
    font-size: 0.88rem;
    position: relative;
  }
  .mv.book {
    color: var(--muted);
  }
  .mv.left {
    outline: 2px solid #b7791f;
  }
  .mv.cur {
    background: var(--accent);
    color: #fff;
  }
  .dot {
    display: inline-block;
    width: 0.4rem;
    height: 0.4rem;
    border-radius: 50%;
    background: #2b6cb0;
    margin-left: 0.2rem;
    vertical-align: super;
  }
  .toggle {
    display: flex;
    gap: 0.4rem;
    align-items: center;
  }
  .course-note {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    border-top: 1px solid var(--border);
    padding-top: 0.6rem;
    align-items: flex-start;
  }
  .label {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .md :global(p) {
    margin: 0 0 0.4rem;
  }
</style>
