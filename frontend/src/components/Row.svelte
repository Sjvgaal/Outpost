<script lang="ts">
  import type { Key } from 'chessground/types';
  import Board from './Board.svelte';
  import NoteEditor from './NoteEditor.svelte';
  import TagChips from './TagChips.svelte';
  import type { CourseSession } from '../lib/course-session.svelte';
  import { arrow, boardState, uciFromBoard, uciSquares } from '../lib/board-state';
  import { toasts } from '../lib/toast.svelte';
  import {
    addLine,
    deleteEdge,
    edgesFrom,
    getEdge,
    lichessAnalysisUrl,
    mainEdge,
    pathTo,
    setEdgeNote,
    setMainMove,
    setPositionNote,
    setPositionTags,
    traceLine,
  } from '../core/course';
  import { positionFromKey, turnOfKey, type PositionKey } from '../core/fen-key';
  import { formatSanLine } from '../core/moves';
  import { isTransposition, type Edge } from '../core/types';

  interface Props {
    session: CourseSession;
    anchorKey: PositionKey;
    /** UCI moves from the root to the anchor. */
    anchorPath: string[];
    /** Ply of the anchor position (0 = white to make move 1). */
    anchorPly: number;
    /** The book move this row shows, or null for the "new move" row. */
    edge: Edge | null;
    orientation: 'white' | 'black';
    showArrows: boolean;
    onadvance?: (edge: Edge) => void;
    ongohere?: (path: string[]) => void;
    /** The stored line that reaches a book position (for transposition rows). */
    lineTo?: (key: PositionKey) => string;
  }

  let { session, anchorKey, anchorPath, anchorPly, edge, orientation, showArrows, onadvance, ongohere, lineTo }: Props =
    $props();

  /** This row's move is not stored from the anchor but leads into a covered position. */
  const isTp = $derived(!!edge && isTransposition(edge));
  const tpLine = $derived.by(() => {
    void session.rev;
    return isTp && edge ? (lineTo?.(edge.to) ?? '') : '';
  });

  // Moves played on this row's board after the row's own move, with an undo cursor.
  let moves = $state<string[]>([]);
  let cursor = $state(0);

  const played = $derived(moves.slice(0, cursor));
  const fullLine = $derived(edge ? [edge.uci, ...played] : played);
  const trace = $derived.by(() => {
    void session.rev;
    return traceLine(session.course, anchorKey, fullLine, session.book);
  });
  const steps = $derived(trace.steps);
  const curKey = $derived(steps.at(-1)?.played.to ?? anchorKey);
  const prevKey = $derived(steps.length >= 2 ? steps[steps.length - 2]!.played.to : anchorKey);
  const pos = $derived(positionFromKey(curKey));
  const board = $derived(boardState(curKey, pos));
  const course = $derived.by(() => {
    void session.rev;
    return session.course;
  });

  const lastStep = $derived(steps.at(-1));
  const lastEdge = $derived.by(() => {
    void session.rev;
    return lastStep?.bookEdge ? getEdge(session.course, prevKey, lastStep.played.uci) : undefined;
  });
  const positionData = $derived.by(() => {
    void session.rev;
    return session.course.positions[trace.inBook ? curKey : trace.lastBookKey];
  });
  const shapes = $derived.by(() => {
    void session.rev;
    if (!showArrows || !trace.inBook || pos.turn !== session.course.side) return [];
    const reply = mainEdge(session.course, curKey);
    return reply ? [arrow(reply.uci)] : [];
  });
  const repliesCount = $derived.by(() => {
    void session.rev;
    return edge ? edgesFrom(session.course, edge.to).length : 0;
  });
  const isRepertoireMove = $derived(!!edge && !isTp && turnOfKey(anchorKey) === course.side);
  const edgeTags = $derived.by(() => {
    void session.rev;
    return edge ? (session.course.positions[edge.to]?.tags ?? []) : [];
  });
  const canAdd = $derived(fullLine.length > 0 && steps.some((s) => !s.bookEdge));
  const lineSans = $derived(steps.map((s) => s.played.san));
  const allSans = $derived.by(() => {
    // Moves past the cursor (redo) are shown greyed out.
    if (cursor >= moves.length) return [];
    const t = traceLine(session.course, anchorKey, edge ? [edge.uci, ...moves] : moves, session.book);
    return t.steps.slice(fullLine.length).map((s) => s.played.san);
  });
  /** The last move along the line that ended in a book position (also after a transposition). */
  const outOfBookAfter = $derived.by(() => {
    const i = steps.findLastIndex((s) => s.inBook);
    return i >= 0 ? formatSanLine([steps[i]!.played.san], anchorPly + i) : '';
  });
  const moveLabel = $derived(edge ? formatSanLine([edge.san], anchorPly) : 'New move from here');

  function onmove(orig: Key, dest: Key) {
    const uci = uciFromBoard(pos, orig, dest);
    if (!uci) return;
    moves = [...moves.slice(0, cursor), uci];
    cursor = moves.length;
  }

  const undo = () => (cursor = Math.max(0, cursor - 1));
  const redo = () => (cursor = Math.min(moves.length, cursor + 1));
  const reset = () => {
    moves = [];
    cursor = 0;
  };
  const jumpTo = (i: number) => (cursor = i);

  function advance() {
    if (edge) onadvance?.(edge);
  }

  function addToCourse() {
    const results = session.mutate((c) => addLine(c, anchorKey, fullLine));
    const added = results.filter((r) => r.created).length;
    toasts.show(`Added ${added} move${added === 1 ? '' : 's'} to the course`);
    if (!edge) reset();
  }

  function goHere() {
    if (!trace.inBook) return;
    const path = steps.every((s) => s.inBook)
      ? [...anchorPath, ...fullLine]
      : pathTo(session.course, curKey)?.map((e) => e.uci);
    if (path) ongohere?.(path);
  }

  function makeMain() {
    if (edge) session.mutate((c) => setMainMove(c, anchorKey, edge.uci));
  }

  function remove() {
    if (!edge) return;
    const label = formatSanLine([edge.san], anchorPly);
    const sub = repliesCount ? ' and everything after it that is not reachable another way' : '';
    if (!confirm(`Delete ${label}${sub}?`)) return;
    session.mutateWithUndo(`Deleted ${label}`, (c) => deleteEdge(c, anchorKey, edge.uci));
  }

  const stop = (e: Event) => e.stopPropagation();
</script>

<article
  class="row"
  class:scratch={!edge}
  data-testid={edge ? 'row' : 'new-move-row'}
  data-san={edge?.san}
  data-key={curKey}
>
  <div class="board-col">
    <Board
      fen={board.fen}
      {orientation}
      turnColor={board.turnColor}
      dests={board.dests}
      check={board.check}
      lastMove={uciSquares(fullLine.at(-1))}
      {shapes}
      {onmove}
      testid="row-board"
    />
  </div>

  <!-- Tapping the notes area (not the board) advances. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="notes-col" onclick={advance}>
    <div class="row-head">
      {#if edge}
        <button class="move" onclick={(e) => (stop(e), advance())} data-testid="row-header">
          <span class="san">{moveLabel}</span>
          {#if repliesCount}<span class="muted">{repliesCount} {repliesCount === 1 ? 'reply' : 'replies'}</span>{/if}
          <span class="go" aria-hidden="true">→</span>
        </button>
        {#if isRepertoireMove}
          {#if edge.main}
            <span class="badge main" title="Main repertoire move">★ main</span>
          {:else}
            <button class="badge alt" onclick={(e) => (stop(e), makeMain())} title="Make this the main move">
              ☆ make main
            </button>
          {/if}
        {/if}
        {#if isTp}
          <span class="badge transposed" data-testid="transposition">transposition</span>
        {/if}
        {#each edgeTags as t (t)}<span class="badge tag">{t}</span>{/each}
      {:else}
        <span class="move static"><span class="san">{moveLabel}</span></span>
      {/if}
    </div>
    {#if tpLine}
      <p class="tp-line" data-testid="transposes-to">Same position as <strong>{tpLine}</strong></p>
    {/if}

    {#if lineSans.length > (edge ? 1 : 0) || allSans.length}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="line" onclick={stop} data-testid="row-line">
        {#each lineSans.slice(edge ? 1 : 0) as san, i (i)}
          <button class="ply" onclick={() => jumpTo(i + 1)}>
            {formatSanLine([san], anchorPly + (edge ? 1 : 0) + i)}
          </button>
        {/each}
        {#each allSans as san, i (i)}
          <button class="ply future" onclick={() => jumpTo(cursor + i + 1)}>{san}</button>
        {/each}
      </div>
    {/if}

    {#if fullLine.length === 0}
      <p class="hint">Play a move on this board, then add it to the course.</p>
    {:else if trace.inBook}
      {#if trace.transposed && !(isTp && played.length === 0)}
        <span class="badge transposed" data-testid="transposed">transposed</span>
      {/if}
      {#if lastEdge}
        <NoteEditor
          label="Move note"
          placeholder="Why this move, or how to meet it…"
          value={lastEdge.note}
          onsave={(t) => session.mutate((c) => setEdgeNote(c, prevKey, lastEdge.uci, t))}
          testid="move-note"
        />
      {/if}
      <NoteEditor
        label="Position note"
        placeholder="Plans, ideas, typical structures…"
        value={positionData?.note ?? ''}
        onsave={(t) => session.mutate((c) => setPositionNote(c, curKey, t))}
        testid="position-note"
      />
      <TagChips
        tags={positionData?.tags ?? []}
        onchange={(tags) => session.mutate((c) => setPositionTags(c, curKey, tags))}
      />
    {:else}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="oob" onclick={stop} data-testid="out-of-book">
        <strong>{outOfBookAfter ? `Out of book after ${outOfBookAfter}` : 'Out of book'}</strong>
        <div class="playon">
          <button disabled title="Arrives in phase 2">Analyse</button>
          <button disabled title="Arrives in phase 2">Play vs computer</button>
          <a class="button" href={lichessAnalysisUrl(curKey)} target="_blank" rel="noopener">Open in Lichess ↗</a>
        </div>
      </div>
      {#if positionData?.note}
        <NoteEditor label="Last book position" value={positionData.note} readonly dimmed />
      {/if}
    {/if}

    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="toolbar" onclick={stop}>
      <button class="icon" onclick={undo} disabled={cursor === 0} aria-label="Undo move" title="Undo">↶</button>
      <button class="icon" onclick={redo} disabled={cursor >= moves.length} aria-label="Redo move" title="Redo">
        ↷
      </button>
      <button
        class="icon"
        onclick={reset}
        disabled={moves.length === 0}
        aria-label="Reset row"
        title="Reset to the row start"
      >
        ⟲
      </button>
      <button onclick={addToCourse} disabled={!canAdd} data-testid="add-line">Add line to course</button>
      <button onclick={goHere} disabled={!trace.inBook || fullLine.length === 0} data-testid="go-here">Go here</button>
      {#if edge && !isTp}
        <button class="danger icon" onclick={remove} aria-label="Delete move" title="Delete move">🗑</button>
      {/if}
    </div>
  </div>
</article>

<style>
  .row {
    display: grid;
    grid-template-columns: minmax(260px, 340px) minmax(0, 1fr);
    gap: 1rem;
    padding: 0.9rem;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  .row.scratch {
    border-style: dashed;
  }
  @media (max-width: 700px) {
    .row {
      grid-template-columns: minmax(0, 1fr);
    }
    .board-col {
      max-width: 420px;
      width: 100%;
      margin: 0 auto;
    }
  }
  .notes-col {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
    cursor: pointer;
  }
  .row.scratch .notes-col {
    cursor: default;
  }
  .row-head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-wrap: wrap;
  }
  .move {
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    font: inherit;
    background: none;
    border: none;
    color: inherit;
    padding: 0.25rem 0;
    min-height: 44px;
    cursor: pointer;
    flex: 1;
    text-align: left;
  }
  .move.static {
    cursor: default;
    align-items: center;
  }
  .san {
    font-size: 1.35rem;
    font-weight: 650;
  }
  .row.scratch .san {
    font-size: 1rem;
    color: var(--muted);
  }
  .go {
    margin-left: auto;
    font-size: 1.3rem;
    color: var(--accent);
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .badge {
    font-size: 0.75rem;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--muted);
    background: none;
    font-family: inherit;
  }
  .badge.main {
    color: #b7791f;
    border-color: #b7791f;
  }
  button.badge {
    min-height: 32px;
    cursor: pointer;
  }
  .badge.transposed {
    align-self: flex-start;
    background: #6b46c1;
    border-color: #6b46c1;
    color: white;
  }
  .tp-line {
    margin: -0.3rem 0 0;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: 0.15rem;
    cursor: default;
  }
  .ply {
    font: inherit;
    font-size: 0.9rem;
    border: none;
    background: var(--bg);
    color: var(--fg);
    border-radius: 6px;
    padding: 0.2rem 0.45rem;
    min-height: 32px;
    cursor: pointer;
  }
  .ply.future {
    opacity: 0.45;
  }
  .hint {
    color: var(--muted);
    margin: 0;
  }
  .oob {
    background: color-mix(in srgb, #d69e2e 15%, transparent);
    border: 1px solid color-mix(in srgb, #d69e2e 50%, transparent);
    border-radius: 8px;
    padding: 0.6rem 0.75rem;
    cursor: default;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .playon {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
  }
  .toolbar {
    display: flex;
    gap: 0.35rem;
    flex-wrap: wrap;
    margin-top: auto;
    padding-top: 0.4rem;
    cursor: default;
  }
  .danger {
    margin-left: auto;
  }
</style>
