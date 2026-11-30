<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Key } from 'chessground/types';
  import Board from './Board.svelte';
  import NoteEditor from './NoteEditor.svelte';
  import TagMenu from './TagMenu.svelte';
  import StatBars from './StatBars.svelte';
  import EvalBar from './EvalBar.svelte';
  import Icon from './Icon.svelte';
  import type { RowLayout } from '../storage';
  import type { CourseSession } from '../lib/course-session.svelte';
  import { arrow, boardState, uciFromBoard, uciSquares } from '../lib/board-state';
  import { toasts } from '../lib/toast.svelte';
  import {
    addLine,
    deleteEdge,
    edgesFrom,
    getEdge,
    lichessAnalysisUrl,
    lineNotes,
    mainEdge,
    pathTo,
    setEdgeNote,
    setMainMove,
    setPositionNote,
    setPositionTags,
    traceLine,
    type LineStop,
  } from '../core/course';
  import { positionFromKey, turnOfKey, type PositionKey } from '../core/fen-key';
  import { formatSanLine } from '../core/moves';
  import { isTransposition, type Edge } from '../core/types';
  import { isGap, type ExplorerData, type ExplorerMove } from '../core/explorer';
  import type { MoveTally } from '../core/games';
  import EngineLines from './EngineLines.svelte';
  import { engine, type Analysis } from '../engine/manager.svelte';
  import { keyToFen } from '../core/fen-key';
  import type { FocusRequest } from '../lib/focus';
  import { reducedMotion } from '../lib/motion';

  interface Props {
    session: CourseSession;
    anchorKey: PositionKey;
    /** UCI moves from the root to the anchor. */
    anchorPath: string[];
    /** Ply of the anchor position (0 = white to make move 1). */
    anchorPly: number;
    /** The positions from the root to the anchor (for the story of earlier notes). */
    lineStops?: LineStop[];
    /** The book move this row shows, or null for the "new move" row. */
    edge: Edge | null;
    orientation: 'white' | 'black';
    showArrows: boolean;
    /** rail: board | notes | side rail. column: stats under the board. */
    layout?: RowLayout;
    onadvance?: (edge: Edge) => void;
    ongohere?: (path: string[]) => void;
    /** Explorer stats for this row's move, and the anchor's explorer data. */
    stats?: ExplorerMove | undefined;
    explorer?: ExplorerData | undefined;
    /** Your own games with this move from the anchor. */
    mine?: MoveTally | undefined;
    /** Open the focused view (Analyse / Play vs computer). */
    onfocus?: (req: FocusRequest) => void;
    /** This row owns the engine (the last row touched) and the engine is on. */
    analyse?: boolean;
    onactivate?: () => void;
    /** The stored line that reaches a book position (for transposition rows). */
    lineTo?: (key: PositionKey) => string;
  }

  let {
    session,
    anchorKey,
    anchorPath,
    anchorPly,
    lineStops = [],
    edge,
    stats,
    explorer,
    mine,
    orientation,
    showArrows,
    layout = 'rail',
    onadvance,
    ongohere,
    lineTo,
    analyse = false,
    onactivate,
    onfocus,
  }: Props = $props();

  /** A popular move that is not in the repertoire (gap finder). */
  const gap = $derived(!!edge && isGap(edge));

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
  const isRepertoireMove = $derived(!!edge && !isTp && !gap && turnOfKey(anchorKey) === course.side);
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
  /**
   * The story: position notes along the whole line (root → anchor → this row's moves) before
   * the position whose note is shown. They sit above that note and only show when scrolling up.
   */
  const shownKey = $derived(trace.inBook ? curKey : trace.lastBookKey);
  const earlier = $derived.by(() => {
    void session.rev;
    if (fullLine.length === 0) return [];
    const stops = [...lineStops];
    steps.forEach((s, i) => {
      if (s.inBook) stops.push({ key: s.played.to, label: formatSanLine([s.played.san], anchorPly + i) });
    });
    const at = stops.findLastIndex((s) => s.key === shownKey);
    return lineNotes(session.course, at >= 0 ? stops.slice(0, at) : stops, shownKey);
  });

  let storyEl = $state<HTMLElement>();
  let currentEl = $state<HTMLElement>();
  /** Height of the story box, and of the shown note itself (the box is never smaller). */
  let storyHeight = $state(0);
  let currentHeight = $state(0);
  /** Keep the shown note at the top until the user scrolls up into the story. */
  let pinned = true;

  function pin() {
    if (storyEl && currentEl) storyEl.scrollTop = currentEl.offsetTop;
  }
  $effect(() => {
    // A new position (or a new set of earlier notes) starts at its own note again.
    void shownKey;
    void earlier.length;
    pinned = true;
    pin();
  });
  $effect(() => {
    // Rows resize while boards mount and explorer stats arrive.
    void storyHeight;
    void currentHeight;
    if (pinned) pin();
  });
  function onstoryscroll() {
    if (storyEl && currentEl) pinned = Math.abs(storyEl.scrollTop - currentEl.offsetTop) < 2;
  }
  /** Scroll so the previous note in the story comes into view. */
  function showEarlier(e: Event) {
    e.stopPropagation();
    const prev = storyEl?.querySelector<HTMLElement>('.story-earlier > li:last-child');
    if (!storyEl || !prev) return;
    storyEl.scrollTo({ top: prev.offsetTop, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  const moveLabel = $derived(edge ? formatSanLine([edge.san], anchorPly) : 'New move from here');

  function onmove(orig: Key, dest: Key) {
    const uci = uciFromBoard(pos, orig, dest);
    if (!uci) return;
    moves = [...moves.slice(0, cursor), uci];
    cursor = moves.length;
  }

  // Engine: analyse the position on this row's board while this row is active.
  const fen = $derived(keyToFen(curKey, 0, Math.floor((anchorPly + fullLine.length) / 2) + 1));
  let analysis = $state<Analysis | undefined>();
  $effect(() => {
    if (!analyse) {
      analysis = undefined;
      return;
    }
    const h = engine.analyse('row', fen, { multiPv: 3 }, (a) => (analysis = a));
    return () => h.stop();
  });

  /** The last book position along this row's line, and the moves after it. */
  function fromBook(): { startFen: string; line: string[] } {
    const i = steps.findLastIndex((s) => s.inBook);
    const startKey = i >= 0 ? steps[i]!.played.to : anchorKey;
    const bookPly = anchorPly + i + 1;
    return { startFen: keyToFen(startKey, 0, Math.floor(bookPly / 2) + 1), line: fullLine.slice(i + 1) };
  }
  const openAnalyse = () => onfocus?.({ kind: 'analyse', ...fromBook() });
  const openPlay = () => onfocus?.({ kind: 'play', ...fromBook() });

  const savedAnalyses = $derived.by(() => {
    void session.rev;
    return edge ? session.course.analyses.filter((a) => a.fromKey === edge.to) : [];
  });

  function playLine(ucis: string[]) {
    moves = [...moves.slice(0, cursor), ...ucis];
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
    if (edge && !gap) onadvance?.(edge);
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

{#snippet boardSnip()}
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
{/snippet}

{#snippet plies()}
  <div class="line" data-testid="row-line">
    {#if lineSans.length > (edge ? 1 : 0) || allSans.length}
      {#each lineSans.slice(edge ? 1 : 0) as san, i (i)}
        <button class="ply" class:current={i + 1 === cursor} onclick={() => jumpTo(i + 1)}>
          {formatSanLine([san], anchorPly + (edge ? 1 : 0) + i)}
        </button>
      {/each}
      {#each allSans as san, i (i)}
        <button class="ply future" onclick={() => jumpTo(cursor + i + 1)}>{san}</button>
      {/each}
    {:else}
      <span class="line-hint">{edge ? 'Play on the board' : 'Play a move'}</span>
    {/if}
  </div>
{/snippet}

{#snippet nav()}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="nav" onclick={stop}>
    <button class="icon nav-btn" onclick={undo} disabled={cursor === 0} aria-label="Undo move" title="Previous move">
      <Icon name="prev" />
    </button>
    {#if layout === 'column'}{@render plies()}{/if}
    <button
      class="icon nav-btn"
      onclick={redo}
      disabled={cursor >= moves.length}
      aria-label="Redo move"
      title="Next move"
    >
      <Icon name="next" />
    </button>
    <button
      class="icon nav-btn"
      onclick={reset}
      disabled={moves.length === 0}
      aria-label="Reset row"
      title="Reset to the row start"
    >
      <Icon name="reset" />
    </button>
    {#if layout === 'rail'}{@render plies()}{/if}
  </div>
{/snippet}

{#snippet header()}
  <div class="row-head">
    {#if edge}
      <button class="move" onclick={(e) => (stop(e), advance())} data-testid="row-header">
        <span class="san">{moveLabel}</span>
        {#if repliesCount}<span class="muted">{repliesCount} {repliesCount === 1 ? 'reply' : 'replies'}</span>{/if}
        {#if !gap}<span class="go"><Icon name="go" size={16} /></span>{/if}
      </button>
    {:else}
      <span class="move static"><span class="san">{moveLabel}</span></span>
    {/if}
    {#if trace.inBook && fullLine.length > 0}
      <TagMenu
        tags={positionData?.tags ?? []}
        variant={layout === 'rail' ? 'dots' : 'icons'}
        onchange={(tags) => session.mutate((c) => setPositionTags(c, curKey, tags))}
      />
    {/if}
    <span class="spacer"></span>
    {#if isRepertoireMove && edge}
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
    {#if gap}
      <span class="badge gap-badge" data-testid="gap">not in repertoire</span>
    {/if}
  </div>
{/snippet}

{#snippet notes()}
  {#if savedAnalyses.length}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="chips-row" onclick={stop}>
      {#each savedAnalyses as a (a.id)}
        <button
          class="badge analysis-chip"
          onclick={() => onfocus?.({ kind: 'analyse', startFen: '', line: [], saved: a })}
          data-testid="analysis-chip"
        >
          <Icon name="analyse" size={13} />
          {a.title || 'analysis'}
        </button>
      {/each}
    </div>
  {/if}
  {#if tpLine}
    <p class="tp-line" data-testid="transposes-to">Same position as <strong>{tpLine}</strong></p>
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
    {#snippet positionNote()}
      <NoteEditor
        label="Position note"
        placeholder="Plans, ideas, typical structures…"
        value={positionData?.note ?? ''}
        onsave={(t) => session.mutate((c) => setPositionNote(c, curKey, t))}
        testid="position-note"
      />
    {/snippet}
    {@render story(positionNote)}
  {:else}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="oob" onclick={stop} data-testid="out-of-book">
      <strong>{outOfBookAfter ? `Out of book after ${outOfBookAfter}` : 'Out of book'}</strong>
      <div class="playon">
        <button onclick={openAnalyse} data-testid="oob-analyse">Analyse</button>
        <button onclick={openPlay} data-testid="oob-play">Play vs computer</button>
        <a class="button" href={lichessAnalysisUrl(curKey)} target="_blank" rel="noopener">
          Open in Lichess <Icon name="external" size={14} />
        </a>
      </div>
    </div>
    {#snippet lastBookNote()}
      {#if positionData?.note}
        <NoteEditor label="Last book position" value={positionData.note} readonly dimmed />
      {/if}
    {/snippet}
    {@render story(lastBookNote)}
  {/if}
{/snippet}

<!--
  The shown position note, with the notes of the earlier positions in the line above it.
  The box opens scrolled to the shown note; scrolling up reads the line's story so far.
  The earlier notes do not make the row taller (contain: size): the box fills the space
  the row already has, and is at least as tall as the shown note.
-->
{#snippet story(current: Snippet)}
  {#if earlier.length}
    <div
      class="story"
      bind:this={storyEl}
      bind:clientHeight={storyHeight}
      onscroll={onstoryscroll}
      style:--current-height="{currentHeight}px"
      data-testid="note-story"
    >
      <ol class="story-earlier" data-testid="earlier-notes">
        {#each earlier as n (n.key)}
          <li>
            <NoteEditor label="After {n.label}" value={n.note} readonly dimmed plainLabel testid="earlier-note" />
          </li>
        {/each}
      </ol>
      <div class="story-current" bind:this={currentEl} style:min-height="{storyHeight}px">
        <div bind:offsetHeight={currentHeight}>
          <button class="story-up" onclick={showEarlier} data-testid="show-earlier">
            <Icon name="up" size={13} />
            {earlier.length} earlier {earlier.length === 1 ? 'note' : 'notes'} in this line
          </button>
          {@render current()}
        </div>
      </div>
    </div>
  {:else}
    {@render current()}
  {/if}
{/snippet}

{#snippet engineSnip()}
  {#if analyse}
    <EngineLines
      {analysis}
      {fen}
      maxMoves={layout === 'rail' ? 6 : 8}
      loading={engine.status === 'loading'}
      engineName={engine.flavor}
      onplay={playLine}
      showBar={false}
      plain
    />
  {/if}
{/snippet}

{#snippet statsSnip()}
  <StatBars
    {stats}
    anchorTotal={explorer?.total}
    db={explorer?.db}
    {mine}
    labels={layout === 'rail' ? 'side' : 'above'}
  />
{/snippet}

{#snippet analyseButtons()}
  <button onclick={openAnalyse} data-testid="row-analyse"><Icon name="analyse" size={15} /> Analyse</button>
  <button onclick={openPlay} data-testid="row-play"><Icon name="play" size={13} /> Play</button>
{/snippet}

{#snippet deleteButton()}
  {#if edge && !isTp && !gap}
    <button class="danger delete" onclick={remove} aria-label="Delete move" title="Delete this move from the course">
      <Icon name="trash" size={16} />{#if layout === 'column'}<span aria-hidden="true">Delete</span>{/if}
    </button>
  {/if}
{/snippet}

{#snippet goButton()}
  <button onclick={goHere} disabled={!trace.inBook || fullLine.length === 0} data-testid="go-here">Go here</button>
{/snippet}

{#snippet addButton()}
  <button class="primary add" onclick={addToCourse} disabled={!canAdd} data-testid="add-line">
    <Icon name="plus" size={15} /> Add line to course
  </button>
{/snippet}

<article
  onpointerupcapture={() => onactivate?.()}
  class="row layout-{layout}"
  class:scratch={!edge}
  class:gap
  data-testid={edge ? 'row' : 'new-move-row'}
  data-san={edge?.san}
  data-key={curKey}
  data-layout={layout}
>
  {#if layout === 'rail'}
    <div class="board-col">
      {@render boardSnip()}
      {@render nav()}
    </div>

    <!-- Tapping the notes area (not the board) advances. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="notes-col" onclick={(e) => !(e.target as Element).closest('a') && advance()}>
      {@render header()}
      {@render notes()}
    </div>

    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="rail" onclick={stop}>
      {@render engineSnip()}
      {@render statsSnip()}
      <div class="rail-actions">
        <div class="pair">{@render analyseButtons()}</div>
        {@render addButton()}
        <div class="pair">
          {@render goButton()}
          {@render deleteButton()}
        </div>
      </div>
    </div>
  {:else}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="board-col" onclick={stop}>
      <div class="board-line">
        {#if analyse}<EvalBar {analysis} {fen} {orientation} />{/if}
        <div class="board-box">{@render boardSnip()}</div>
      </div>
      {@render nav()}
      {@render engineSnip()}
      {@render statsSnip()}
    </div>

    <!-- Tapping the notes area (not the board) advances. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="notes-col" onclick={(e) => !(e.target as Element).closest('a') && advance()}>
      {@render header()}
      {@render notes()}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="actions" onclick={stop}>
        {@render analyseButtons()}
        <span class="spacer"></span>
        {@render deleteButton()}
        {@render goButton()}
        {@render addButton()}
      </div>
    </div>
  {/if}
</article>

<style>
  /*
   * Two layouts (prefs.rowLayout):
   *  - rail:   board + move navigation | notes | side rail (engine, result bars, actions)
   *  - column: board column (eval bar, navigation, engine, result bars) | notes + actions
   */
  .row {
    display: grid;
    gap: 1.5rem;
    padding: 1.25rem;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
  }
  .layout-rail {
    grid-template-columns: minmax(260px, 300px) minmax(0, 1fr) 15.5rem;
    grid-template-areas: 'board notes rail';
  }
  .layout-column {
    grid-template-columns: minmax(270px, 350px) minmax(0, 1fr);
    grid-template-areas: 'board notes';
    gap: 2rem;
  }
  .board-col {
    grid-area: board;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  .notes-col {
    grid-area: notes;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    cursor: pointer;
  }
  .rail {
    grid-area: rail;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
    padding-left: 1.25rem;
    border-left: 1px solid var(--border);
    cursor: default;
  }
  /* Narrower screens (iPad portrait): the rail moves under the notes. */
  @media (max-width: 1000px) {
    .layout-rail {
      grid-template-columns: minmax(240px, 300px) minmax(0, 1fr);
      grid-template-areas: 'board notes' 'board rail';
      row-gap: 1rem;
    }
    .rail {
      padding: 1rem 0 0;
      border-left: 0;
      border-top: 1px solid var(--border);
    }
  }
  @media (max-width: 700px) {
    .row.layout-rail,
    .row.layout-column {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: 'board' 'notes' 'rail';
      gap: 1rem;
    }
    .board-col {
      max-width: 420px;
      width: 100%;
      margin: 0 auto;
    }
  }

  .row.scratch {
    border-style: dashed;
  }
  .row.scratch .notes-col {
    cursor: default;
  }
  .row.gap {
    background: color-mix(in srgb, var(--card) 55%, var(--bg));
    border-style: dashed;
    border-color: var(--border-strong);
  }
  .row.gap .notes-col {
    cursor: default;
  }
  .row.gap .board-col,
  .row.gap .notes-col {
    opacity: 0.75;
    transition: opacity 0.2s;
  }
  .row.gap:focus-within :is(.board-col, .notes-col),
  .row.gap:hover :is(.board-col, .notes-col) {
    opacity: 1;
  }

  /* ---- board column ---- */
  .board-line {
    display: flex;
    gap: 6px;
  }
  .board-box {
    flex: 1;
    min-width: 0;
  }
  .nav {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    cursor: default;
  }
  .nav-btn {
    border: 0;
    background: var(--subtle);
    border-radius: 10px;
  }
  .line {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem;
    padding: 0 0.3rem;
    font-variant-numeric: tabular-nums;
  }
  .layout-column .line {
    justify-content: center;
    align-self: stretch;
    border-radius: 10px;
    background: color-mix(in srgb, var(--subtle) 50%, transparent);
  }
  .line-hint {
    font-size: 0.8rem;
    color: var(--muted);
  }
  .ply {
    font-size: 0.85rem;
    border: none;
    background: transparent;
    color: var(--muted);
    border-radius: 6px;
    padding: 0.15rem 0.4rem;
    min-height: 32px;
  }
  .ply.current {
    background: var(--subtle);
    color: var(--fg);
    font-weight: 650;
  }
  .ply.future {
    opacity: 0.5;
  }

  /* ---- header ---- */
  .row-head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-wrap: wrap;
  }
  .move {
    display: flex;
    justify-content: flex-start;
    align-items: center;
    gap: 0.6rem;
    font: inherit;
    background: none;
    border: none;
    color: inherit;
    padding: 0.25rem 0;
    min-height: 44px;
    cursor: pointer;
    text-align: left;
  }
  .move.static {
    cursor: default;
  }
  .san {
    font-size: 1.4rem;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .row.scratch .san {
    font-size: 1rem;
    color: var(--muted);
  }
  .go {
    display: inline-flex;
    color: var(--muted);
  }
  .spacer {
    flex: 1;
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.75rem;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--muted);
    background: none;
    font-family: inherit;
  }
  button.badge {
    min-height: 32px;
    cursor: pointer;
  }
  .badge.main {
    color: var(--accent);
    border-color: var(--accent);
  }
  .badge.transposed {
    align-self: flex-start;
    background: var(--transposition);
    border-color: var(--transposition);
    color: var(--card);
  }
  .gap-badge {
    border-style: dashed;
    border-color: var(--border-strong);
  }

  /* ---- notes ---- */
  .story {
    position: relative;
    flex: 1 1 0;
    min-height: max(var(--current-height), 7rem);
    contain: size;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .story-earlier {
    list-style: none;
    margin: 0;
    padding: 0 0 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .story-current {
    border-top: 1px solid var(--border);
  }
  .story-up {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    margin: 0.35rem 0 0;
    padding: 0.1rem 0.4rem;
    font-size: 0.75rem;
    color: var(--muted);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .story-up:hover {
    color: var(--fg);
  }
  .chips-row {
    display: flex;
    gap: 0.35rem;
    flex-wrap: wrap;
    cursor: default;
  }
  .analysis-chip {
    border-color: var(--tag-review);
    color: var(--tag-review);
  }
  .tp-line {
    margin: -0.3rem 0 0;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .hint {
    color: var(--muted);
    margin: 0;
  }
  .oob {
    background: color-mix(in srgb, var(--warn) 15%, transparent);
    border: 1px solid color-mix(in srgb, var(--warn) 50%, transparent);
    border-radius: 10px;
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

  /* ---- actions ---- */
  .rail-actions {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-top: auto;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.4rem;
  }
  .pair:has(> :only-child) {
    grid-template-columns: minmax(0, 1fr);
  }
  .rail .delete {
    border-color: transparent;
    background: transparent;
  }
  @media (max-width: 1000px) {
    .rail-actions {
      flex-direction: row;
      flex-wrap: wrap;
    }
    .pair {
      display: flex;
    }
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-top: auto;
    padding-top: 0.9rem;
    border-top: 1px solid var(--border);
    cursor: default;
  }
  .actions .delete {
    border-color: transparent;
    background: transparent;
  }
</style>
