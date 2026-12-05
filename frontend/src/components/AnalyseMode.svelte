<script lang="ts">
  import type { Key } from 'chessground/types';
  import type { Snippet } from 'svelte';
  import Board from './Board.svelte';
  import ResultBar from './ResultBar.svelte';
  import EngineLines from './EngineLines.svelte';
  import MoveTree from './MoveTree.svelte';
  import NoteEditor from './NoteEditor.svelte';
  import type { CourseSession } from '../lib/course-session.svelte';
  import { boardState, uciFromBoard, uciSquares, arrow } from '../lib/board-state';
  import { toasts } from '../lib/toast.svelte';
  import {
    addLine as addTreeLine,
    addMove as addTreeMove,
    createTree,
    deleteNode,
    fromPgn,
    mainlineEnd,
    pathOf,
    promote,
    toPgn,
    type AnalysisTree,
    type TreeNode,
  } from '../core/analysis-tree';
  import { addLine, DEFAULT_COURSE_SETTINGS, lichessAnalysisUrl, newId, nowIso, setPositionNote } from '../core/course';
  import { scorePct } from '../core/games';
  import { treeMoves, type GameTree } from '../core/tree';
  import type { Side } from '../core/types';
  import { positionFromFen } from '../core/fen-key';
  import { formatSanLine, plyOf } from '../core/moves';
  import type { Analysis as SavedAnalysis } from '../core/types';
  import { engine, type Analysis } from '../engine/manager.svelte';
  import { explorer } from '../explorer/client.svelte';
  import type { ExplorerData } from '../core/explorer';

  interface Props {
    /** The course this analysis belongs to; without one it is a free analysis board. */
    session?: CourseSession;
    /** Start position: the last book position (full FEN). Ignored when `saved` is given. */
    startFen: string;
    /** Moves to preload from the start (e.g. the out-of-book moves played on a row). */
    line?: string[];
    /** A saved analysis to reopen. */
    saved?: SavedAnalysis;
    orientation: 'white' | 'black';
    /** Optional PGN tree to start from (e.g. a finished game). */
    pgn?: string;
    /** Open a `pgn` at the end of its main line instead of at the start. */
    openAtEnd?: boolean;
    /** Your games' opening trees per colour: your results here, as the side at the bottom. */
    myTrees?: Partial<Record<Side, GameTree>>;
    /** Extra actions, given the line through the current move to its end (SAN, from the start) and the side at the bottom. */
    extra?: Snippet<[{ line: string[]; side: Side }]>;
    /** The analysis as PGN after every change (to keep it while the page is away). */
    onchange?: (pgn: string) => void;
  }
  let {
    session,
    startFen,
    line = [],
    saved,
    orientation: initialOrientation,
    pgn,
    openAtEnd = false,
    myTrees,
    extra,
    onchange,
  }: Props = $props();

  // ---------------------------------------------------------------- tree
  function initTree(): { tree: AnalysisTree; current: TreeNode } {
    if (saved || pgn) {
      const t = fromPgn(saved?.pgn ?? pgn!);
      return { tree: t, current: pgn && !openAtEnd ? t.root : mainlineEnd(t.root) };
    }
    const t = createTree(startFen);
    return { tree: t, current: addTreeLine(t, t.root, line) };
  }
  const init = initTree();
  const tree = init.tree;
  let current = $state.raw<TreeNode>(init.current);
  let version = $state(0);
  // The view mounts once per analysis, so the initial value is what we want.
  // svelte-ignore state_referenced_locally
  let record = $state.raw<SavedAnalysis | undefined>(saved);
  let flipped = $state(false);
  let engineOn = $state(true);
  const orientation = $derived(flipped ? (initialOrientation === 'white' ? 'black' : 'white') : initialOrientation);

  function changed() {
    version++;
    onchange?.(toPgn(tree));
  }
  const select = (n: TreeNode) => (current = n);

  const pos = $derived(positionFromFen(current.fen));
  const board = $derived.by(() => {
    void version;
    return boardState(current.key, pos);
  });

  function onmove(orig: Key, dest: Key) {
    const uci = uciFromBoard(pos, orig, dest);
    if (!uci) return;
    const n = addTreeMove(tree, current, uci);
    if (n) {
      current = n;
      changed();
    }
  }

  function playUcis(ucis: string[]) {
    current = addTreeLine(tree, current, ucis);
    changed();
  }

  function back() {
    if (current.parent) current = current.parent;
  }
  function forward() {
    if (current.children[0]) current = current.children[0];
  }
  const toStart = () => (current = tree.root);
  const toEnd = () => (current = mainlineEnd(current));

  const KEYS: Record<string, () => void> = {
    ArrowLeft: back,
    ArrowRight: forward,
    ArrowUp: toStart,
    Home: toStart,
    ArrowDown: toEnd,
    End: toEnd,
  };

  function onkeydown(e: KeyboardEvent) {
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    const action = KEYS[e.key];
    if (action) {
      action();
      e.preventDefault();
    }
  }

  function promoteCurrent() {
    promote(current);
    changed();
  }

  function deleteCurrent() {
    const p = deleteNode(current);
    if (p) {
      current = p;
      changed();
    }
  }

  // ---------------------------------------------------------------- engine + explorer
  let analysis = $state<Analysis | undefined>();
  $effect(() => {
    if (!engineOn) {
      analysis = undefined;
      return;
    }
    const h = engine.analyse('analyse', current.fen, { multiPv: 3, depth: 22 }, (a) => (analysis = a));
    return () => h.stop();
  });
  const shapes = $derived(
    analysis && analysis.fen === current.fen && analysis.lines[0]?.pv[0]
      ? [arrow(analysis.lines[0].pv[0], 'paleBlue')]
      : [],
  );

  let explorerData = $state<{ key: string; data: ExplorerData | undefined }>();
  $effect(() => {
    const key = current.key;
    const settings = session ? $state.snapshot(session.course.settings) : DEFAULT_COURSE_SETTINGS;
    let cancelled = false;
    explorerData = { key, data: explorer.peek(key, settings) };
    void explorer.get(key, settings).then((data) => !cancelled && (explorerData = { key, data }));
    return () => {
      cancelled = true;
    };
  });
  const explorerNow = $derived(explorerData?.key === current.key ? explorerData.data : undefined);

  // ---------------------------------------------------------------- course
  const inBook = $derived.by(() => {
    if (!session) return false;
    void session.rev;
    return session.book.has(current.key);
  });
  const positionNote = $derived.by(() => {
    if (!session) return '';
    void session.rev;
    return session.course.positions[current.key]?.note ?? '';
  });
  /** Moves from the analysis root to the current node. */
  const selectedLine = $derived(pathOf(current).slice(1));
  const canAddLine = $derived(!!session?.book.has(tree.root.key) && selectedLine.length > 0);
  /** The line through the current move to the end of its branch, from the start (SAN). */
  const lineToEnd = $derived.by(() => {
    void version;
    return pathOf(mainlineEnd(current))
      .slice(1)
      .map((n) => n.san!);
  });

  // ---------------------------------------------------------------- your games
  /** Your results here, as the side at the bottom of the board. */
  const mySide = $derived<Side>(orientation);
  const myTree = $derived(myTrees?.[mySide]);
  const myHere = $derived(myTree?.get(current.key));
  const myMoves = $derived(myTree ? treeMoves(myTree, current.key) : []);

  function addToCourse() {
    if (!session) return;
    const ucis = selectedLine.map((n) => n.uci!);
    const results = session.mutate((c) => addLine(c, tree.root.key, ucis));
    const n = results.filter((r) => r.created).length;
    toasts.show(n ? `Added ${n} move${n === 1 ? '' : 's'} to the course` : 'This line is already in the course');
  }

  function defaultTitle(): string {
    const main = pathOf(mainlineEnd(tree.root))
      .slice(1, 4)
      .map((n) => n.san!);
    const startPly = plyOf(positionFromFen(tree.root.fen));
    return main.length ? `${formatSanLine(main, startPly)} — analysis` : 'Analysis';
  }

  function save() {
    if (!session) return;
    const ts = nowIso();
    const pgnText = toPgn(tree, { Event: record?.title ?? defaultTitle() });
    if (record) {
      const id = record.id;
      session.mutate((c) => {
        const a = c.analyses.find((x) => x.id === id);
        if (a) Object.assign(a, { pgn: pgnText, updatedAt: ts });
        c.updatedAt = ts;
      });
      toasts.show('Analysis saved');
    } else {
      const rec: SavedAnalysis = {
        id: newId(),
        fromKey: tree.root.key,
        title: defaultTitle(),
        pgn: pgnText,
        createdAt: ts,
        updatedAt: ts,
      };
      session.mutate((c) => {
        c.analyses.push(rec);
        c.updatedAt = ts;
      });
      record = rec;
      toasts.show('Analysis saved; reopen it from the “analysis” chip on the row');
    }
  }

  function setComment(t: string) {
    current.comment = t.trim();
    changed();
  }

  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '');
</script>

<svelte:window {onkeydown} />

<div class="analyse" data-testid="analyse-mode">
  <div class="left">
    <div class="board">
      <Board
        fen={current.fen}
        {orientation}
        turnColor={board.turnColor}
        dests={board.dests}
        check={board.check}
        lastMove={uciSquares(current.uci)}
        {shapes}
        {onmove}
        lazyMount={false}
        coordinates
        testid="analyse-board"
      />
    </div>
    <div class="nav">
      <button class="icon" onclick={toStart} aria-label="Start">⏮</button>
      <button class="icon" onclick={back} aria-label="Back" data-testid="analyse-back">◀</button>
      <button class="icon" onclick={forward} aria-label="Forward">▶</button>
      <button class="icon" onclick={toEnd} aria-label="End">⏭</button>
      <button class="icon" onclick={() => (flipped = !flipped)} aria-label="Flip board">⇅</button>
    </div>
  </div>

  <div class="right">
    <section>
      <div class="sec-head">
        <h3>Engine</h3>
        <label class="toggle"><input type="checkbox" bind:checked={engineOn} /> on</label>
      </div>
      {#if engineOn}
        <EngineLines
          {analysis}
          fen={current.fen}
          maxMoves={10}
          loading={engine.status === 'loading'}
          engineName={engine.flavor}
          onplay={playUcis}
        />
      {/if}
    </section>

    <section>
      <h3>Moves</h3>
      <MoveTree root={tree.root} {current} {version} onselect={select} />
      <div class="tree-actions">
        <button class="small" onclick={promoteCurrent} disabled={!current.parent}>Promote</button>
        <button class="small" onclick={deleteCurrent} disabled={!current.parent}> Delete from here </button>
      </div>
    </section>

    <section>
      {#if inBook}
        <NoteEditor
          label="Position note (course)"
          value={positionNote}
          onsave={(t) => session?.mutate((c) => setPositionNote(c, current.key, t))}
          testid="analyse-position-note"
        />
      {:else}
        <NoteEditor label="Analysis note" value={current.comment} onsave={setComment} testid="analyse-node-note" />
      {/if}
    </section>

    {#if myTree}
      <section data-testid="analyse-mine">
        <h3>
          Your games as {mySide}
          <span class="muted">
            · {myHere
              ? `${myHere.games.toLocaleString()} ${myHere.games === 1 ? 'game' : 'games'} · score ${scorePct(myHere)}%`
              : 'none reached this position'}
          </span>
        </h3>
        {#if myHere}
          <ResultBar tally={myHere} labels />
          {#if myMoves.length}
            <table class="explorer mine-table">
              <tbody>
                {#each myMoves.slice(0, 8) as m (m.uci)}
                  <tr data-testid="analyse-mine-move" data-san={m.san}>
                    <td><button class="small mvbtn" onclick={() => playUcis([m.uci])}>{m.san}</button></td>
                    <td>{pct(m.games, myHere.games)}</td>
                    <td class="muted">{m.games.toLocaleString()}</td>
                    <td class="bar"><ResultBar tally={m} /></td>
                    <td>{scorePct(m)}%</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
        {/if}
      </section>
    {/if}

    {#if explorerNow && explorerNow.total > 0}
      <section>
        <h3>Explorer <span class="muted">· {explorerNow.total.toLocaleString()} games</span></h3>
        <table class="explorer">
          <tbody>
            {#each explorerNow.moves.slice(0, 8) as m (m.uci)}
              <tr>
                <td><button class="small mvbtn" onclick={() => playUcis([m.uci])}>{m.san}</button></td>
                <td>{pct(m.total, explorerNow.total)}</td>
                <td class="muted">{m.total.toLocaleString()}</td>
                <td class="muted">{pct(m.white, m.total)} / {pct(m.draws, m.total)} / {pct(m.black, m.total)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>
    {/if}

    <div class="actions">
      {#if session}
        <button onclick={addToCourse} disabled={!canAddLine} data-testid="analyse-add-line">Add line to course</button>
        <button class="primary" onclick={save} data-testid="analyse-save">
          {record ? 'Save changes' : 'Save analysis'}
        </button>
      {/if}
      {@render extra?.({ line: lineToEnd, side: mySide })}
      <a class="button" href={lichessAnalysisUrl(current.key)} target="_blank" rel="noopener">Open in Lichess ↗</a>
    </div>
  </div>
</div>

<style>
  .analyse {
    display: grid;
    grid-template-columns: minmax(300px, min(62vh, 640px)) minmax(0, 1fr);
    gap: 1rem;
    padding: 1rem;
    align-items: start;
  }
  @media (max-width: 900px), (orientation: portrait) {
    .analyse {
      grid-template-columns: minmax(0, 1fr);
    }
    .left {
      max-width: 560px;
      width: 100%;
      margin: 0 auto;
    }
  }
  .left {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    position: sticky;
    top: 0;
  }
  .nav {
    display: flex;
    justify-content: center;
    gap: 0.35rem;
  }
  .right {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  h3 {
    margin: 0;
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .sec-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .toggle {
    display: flex;
    gap: 0.35rem;
    align-items: center;
    font-size: 0.85rem;
  }
  .tree-actions,
  .actions {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
  }
  .muted {
    color: var(--muted);
    font-weight: normal;
    text-transform: none;
  }
  .explorer {
    border-collapse: collapse;
    font-size: 0.85rem;
  }
  .explorer td {
    padding: 0.1rem 0.6rem 0.1rem 0;
  }
  .mvbtn {
    min-width: 3.5rem;
  }
  .explorer .bar {
    width: 8rem;
  }
  .mine-table {
    width: auto;
  }
</style>
