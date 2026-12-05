<script lang="ts">
  /**
   * Enter an over-the-board game by hand, in two steps: the moves on a big board (played or
   * typed), then the details. Moves can also come in from the analysis board.
   */
  import Board from './Board.svelte';
  import Dialog from './Dialog.svelte';
  import { boardState, uciFromBoard, uciSquares } from '../lib/board-state';
  import { formatSanLine, moveFromUci, parseSanLine, playLegal, startPosition } from '../core/moves';
  import { positionKey } from '../core/fen-key';
  import { newId } from '../core/course';
  import { gameFromEntry, type GameAccount, type GameRecord } from '../core/games';
  import type { Side } from '../core/types';
  import { storage } from '../storage';
  import { myGames } from '../games/my-games.svelte';
  import { toasts } from '../lib/toast.svelte';
  import type { Key } from 'chessground/types';
  import { untrack } from 'svelte';

  interface Props {
    open?: boolean;
    /** Event names you used before, offered while typing. */
    events?: string[];
    /** Moves to start with (SAN from the start position): the dialog then opens on the details. */
    initialSans?: string[];
    /** Board orientation to start with (and the default for "You played"). */
    initialColor?: Side;
  }
  let { open = $bindable(false), events = [], initialSans, initialColor }: Props = $props();

  let step = $state<'moves' | 'details'>('moves');
  let orientation = $state<Side>('white');

  let otbAccounts = $state.raw<GameAccount[]>([]);
  let me = $state('');
  let color = $state<Side>('white');
  let opponent = $state('');
  let myRating = $state('');
  let oppRating = $state('');
  let outcome = $state<'win' | 'draw' | 'loss'>('win');
  let date = $state(new Date().toISOString().slice(0, 10));
  let event = $state('');
  let round = $state('');
  let sans = $state<string[]>([]);
  let typed = $state('');
  let typedError = $state('');
  let busy = $state(false);

  $effect(() => {
    if (open) untrack(reset);
  });

  /** A fresh form each time the dialog opens (only `open` triggers this, nothing read here). */
  function reset() {
    sans = initialSans ? [...initialSans] : [];
    orientation = color = initialColor ?? 'white';
    step = sans.length ? 'details' : 'moves';
    typed = typedError = opponent = oppRating = round = '';
    outcome = 'win';
    void storage.listAccounts().then((all) => {
      otbAccounts = all.filter((a) => a.site === 'pgn' && a.otb);
      me ||= otbAccounts[0]?.username ?? '';
    });
  }

  const line = $derived(parseSanLine(startPosition(), sans.join(' ')));
  const pos = $derived(line.pos);
  const board = $derived(boardState(positionKey(pos), pos));
  const lastMove = $derived(uciSquares(line.moves.at(-1)?.uci));

  function onmove(orig: Key, dest: Key) {
    const uci = uciFromBoard(pos, orig, dest);
    const move = uci ? moveFromUci(pos, uci) : undefined;
    if (!move) return;
    sans = [...sans, playLegal(pos, move).played.san];
  }

  function useTyped() {
    try {
      sans = parseSanLine(startPosition(), typed).moves.map((m) => m.san);
      typedError = '';
    } catch (e) {
      typedError = (e as Error).message;
    }
  }

  function next() {
    if (!sans.length) return;
    color = orientation;
    step = 'details';
  }

  const result = $derived<GameRecord['result']>(
    outcome === 'draw' ? '1/2-1/2' : (outcome === 'win') === (color === 'white') ? '1-0' : '0-1',
  );
  const canSave = $derived(!!me.trim() && !!opponent.trim() && !!date && sans.length > 0 && !busy);

  async function save() {
    if (!canSave) return;
    busy = true;
    const name = me.trim();
    const rating = (s: string) => (/^\d{3,4}$/.test(s.trim()) ? Number(s.trim()) : undefined);
    try {
      let acc = otbAccounts.find((a) => a.username.toLowerCase() === name.toLowerCase());
      acc ??= { id: newId(), site: 'pgn', username: name, otb: true, addedAt: new Date().toISOString(), gameCount: 0 };
      const mine = rating(myRating);
      const theirs = rating(oppRating);
      const game = gameFromEntry(
        {
          white: color === 'white' ? name : opponent.trim(),
          black: color === 'black' ? name : opponent.trim(),
          whiteElo: color === 'white' ? mine : theirs,
          blackElo: color === 'black' ? mine : theirs,
          result,
          date,
          event,
          round,
          sans,
        },
        acc,
      );
      if (!game) throw new Error('This game could not be read.');
      await storage.putAccount(acc); // with a server, the account must exist before its games
      await storage.putGames([game]);
      await storage.putAccount({ ...acc, gameCount: await storage.countGames(acc.id) });
      myGames.invalidate();
      toasts.show(`Saved your game against ${opponent.trim()}`);
      open = false;
    } catch (e) {
      toasts.error(
        e instanceof TypeError ? 'Your server cannot be reached; try again when you are online.' : String(e),
      );
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  {open}
  onclose={() => (open = false)}
  title={step === 'moves' ? 'Add an over-the-board game: the moves' : 'Add an over-the-board game: the details'}
  testid="otb-dialog"
  wide
>
  {#if step === 'moves'}
    <div class="moves">
      <div class="board">
        <Board
          fen={board.fen}
          {orientation}
          turnColor={board.turnColor}
          dests={board.dests}
          check={board.check}
          {lastMove}
          {onmove}
          lazyMount={false}
          coordinates
          testid="otb-board"
        />
      </div>
      <div class="line" data-testid="otb-line">
        {#if sans.length}{formatSanLine(sans)}{:else}<span class="muted">
            Play the moves on the board, or type or paste them below.
          </span>{/if}
      </div>
      <div class="row">
        <button class="small" onclick={() => (sans = sans.slice(0, -1))} disabled={!sans.length}>Undo</button>
        <button class="small" onclick={() => (sans = [])} disabled={!sans.length}>Clear</button>
        <button
          class="small"
          onclick={() => (orientation = orientation === 'white' ? 'black' : 'white')}
          aria-label="Flip board"
        >
          ⇅ Flip
        </button>
        <input bind:value={typed} placeholder="1. d4 Nf6 2. c4 g6 …" data-testid="otb-typed" />
        <button class="small" onclick={useTyped} disabled={!typed.trim()} data-testid="otb-use-typed">Use</button>
      </div>
      {#if typedError}<p class="error small">{typedError}</p>{/if}
    </div>
  {:else}
    <div class="details">
      <p class="muted small summary" data-testid="otb-summary">
        {sans.length}
        {sans.length === 1 ? 'move' : 'moves'}: {formatSanLine(sans.slice(0, 12))}{sans.length > 12 ? ' …' : ''}
      </p>
      <label class="field">
        <span>Your name (as in your tournament PGNs)</span>
        <input bind:value={me} list="otb-names" autocomplete="off" data-testid="otb-me" />
        <datalist id="otb-names">
          {#each otbAccounts as a (a.id)}<option value={a.username}></option>{/each}
        </datalist>
      </label>
      <div class="pair">
        <label class="field">
          <span>You played</span>
          <select bind:value={color} data-testid="otb-color">
            <option value="white">White</option>
            <option value="black">Black</option>
          </select>
        </label>
        <label class="field">
          <span>Your rating</span>
          <input bind:value={myRating} inputmode="numeric" placeholder="optional" />
        </label>
      </div>
      <div class="pair">
        <label class="field">
          <span>Opponent</span>
          <input bind:value={opponent} autocomplete="off" data-testid="otb-opponent" />
        </label>
        <label class="field">
          <span>Opponent's rating</span>
          <input bind:value={oppRating} inputmode="numeric" placeholder="optional" data-testid="otb-opp-rating" />
        </label>
      </div>
      <div class="pair">
        <label class="field">
          <span>Result</span>
          <select bind:value={outcome} data-testid="otb-result">
            <option value="win">I won</option>
            <option value="draw">Draw</option>
            <option value="loss">I lost</option>
          </select>
        </label>
        <label class="field">
          <span>Date</span>
          <input type="date" bind:value={date} data-testid="otb-date" />
        </label>
      </div>
      <div class="pair">
        <label class="field">
          <span>Event</span>
          <input bind:value={event} list="otb-events" autocomplete="off" data-testid="otb-event" />
          <datalist id="otb-events">
            {#each events as e (e)}<option value={e}></option>{/each}
          </datalist>
        </label>
        <label class="field">
          <span>Round</span>
          <input bind:value={round} inputmode="numeric" placeholder="optional" data-testid="otb-round" />
        </label>
      </div>
    </div>
  {/if}
  {#snippet actions()}
    {#if step === 'moves'}
      <button onclick={() => (open = false)}>Cancel</button>
      <button class="primary" onclick={next} disabled={!sans.length} data-testid="otb-next">Next</button>
    {:else}
      <button onclick={() => (step = 'moves')} data-testid="otb-back">Back to the moves</button>
      <button class="primary" onclick={save} disabled={!canSave} data-testid="otb-save">Save game</button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .moves,
  .details {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  /* As big as the dialog and the screen height allow: entering moves is the hard part. */
  .board {
    width: min(100%, calc(100dvh - 17rem), 40rem);
    min-width: 240px;
    margin: 0 auto;
  }
  .line {
    font-size: 0.95rem;
    min-height: 1.4rem;
  }
  .row,
  .pair {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .pair > * {
    flex: 1;
    min-width: 10rem;
  }
  .row input {
    flex: 1;
    min-width: 10rem;
  }
  .summary {
    margin: 0;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85rem;
  }
  .error {
    color: var(--danger);
    margin: 0;
  }
</style>
