<script lang="ts">
  import type { Key } from 'chessground/types';
  import Dialog from './Dialog.svelte';
  import Board from './Board.svelte';
  import { boardState, uciFromBoard, uciSquares } from '../lib/board-state';
  import { createCourse } from '../core/course';
  import { formatSanLine, parseSanLine, playMove, startPosition } from '../core/moves';
  import { positionKey } from '../core/fen-key';
  import type { Course, Side } from '../core/types';

  interface Props {
    open: boolean;
    onclose: () => void;
    oncreate: (course: Course) => void;
  }
  let { open, onclose, oncreate }: Props = $props();

  let title = $state('');
  let side = $state<Side>('white');
  let line = $state('');

  const parsed = $derived.by(() => {
    try {
      return { ok: true as const, ...parseSanLine(startPosition(), line) };
    } catch (e) {
      return { ok: false as const, error: (e as Error).message };
    }
  });
  const board = $derived(parsed.ok ? boardState(positionKey(parsed.pos), parsed.pos) : undefined);

  function onmove(orig: Key, dest: Key) {
    if (!parsed.ok) return;
    const uci = uciFromBoard(parsed.pos, orig, dest);
    const r = uci ? playMove(parsed.pos, uci) : undefined;
    if (r) line = formatSanLine([...parsed.moves.map((m) => m.san), r.played.san]);
  }

  function undo() {
    if (parsed.ok) line = formatSanLine(parsed.moves.slice(0, -1).map((m) => m.san));
  }

  function create() {
    if (!parsed.ok) return;
    const course = createCourse({ title: title || defaultTitle, side, rootLine: line });
    oncreate(course);
    title = '';
    line = '';
    side = 'white';
  }

  const defaultTitle = $derived(
    parsed.ok && parsed.moves.length ? `${formatSanLine(parsed.moves.map((m) => m.san))} repertoire` : 'New repertoire',
  );
</script>

<Dialog {open} {onclose} title="New course" testid="new-course-dialog">
  <label class="field">
    <span>Title</span>
    <input bind:value={title} placeholder={defaultTitle} data-testid="new-title" />
  </label>
  <fieldset class="field">
    <legend>Repertoire side</legend>
    <div class="seg">
      <label class:on={side === 'white'}><input type="radio" bind:group={side} value="white" /> White</label>
      <label class:on={side === 'black'}><input type="radio" bind:group={side} value="black" /> Black</label>
    </div>
  </fieldset>
  <label class="field">
    <span>Root line <small>(SAN, or play it on the board; empty = start position)</small></span>
    <input bind:value={line} placeholder="e.g. 1.d4" data-testid="new-root" autocomplete="off" autocapitalize="off" />
  </label>
  {#if !parsed.ok}<p class="error">{parsed.error}</p>{/if}
  {#if board}
    <div class="board">
      <Board
        fen={board.fen}
        orientation={side}
        turnColor={board.turnColor}
        dests={board.dests}
        check={board.check}
        lastMove={uciSquares(parsed.ok ? parsed.moves.at(-1)?.uci : undefined)}
        {onmove}
        lazyMount={false}
      />
    </div>
    <button class="small undo" onclick={undo} disabled={!parsed.ok || parsed.moves.length === 0}>↶ Undo move</button>
  {/if}

  {#snippet actions()}
    <button onclick={onclose}>Cancel</button>
    <button class="primary" onclick={create} disabled={!parsed.ok} data-testid="create-course">Create</button>
  {/snippet}
</Dialog>

<style>
  .board {
    width: min(280px, 100%);
    align-self: center;
  }
  .undo {
    align-self: center;
  }
  .seg {
    display: flex;
    gap: 0.5rem;
  }
  .seg label {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    min-height: 44px;
    cursor: pointer;
  }
  .seg label.on {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 0.3rem;
  }
  .error {
    color: var(--danger);
    margin: 0;
  }
</style>
