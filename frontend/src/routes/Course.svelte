<script lang="ts">
  import { onDestroy } from 'svelte';
  import { flip } from 'svelte/animate';
  import { crossfade, fade, fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import Board from '../components/Board.svelte';
  import NoteEditor from '../components/NoteEditor.svelte';
  import TagMenu from '../components/TagMenu.svelte';
  import Row from '../components/Row.svelte';
  import SyncBadge from '../components/SyncBadge.svelte';
  import FocusView from '../components/FocusView.svelte';
  import AnalyseMode from '../components/AnalyseMode.svelte';
  import PlayMode from '../components/PlayMode.svelte';
  import type { FocusRequest } from '../lib/focus';
  import { keyToFen } from '../core/fen-key';
  import { relayoutBoards } from '../lib/relayout';
  import { CourseSession } from '../lib/course-session.svelte';
  import { boardState, uciSquares } from '../lib/board-state';
  import { courseHref, libraryHref, router } from '../lib/router.svelte';
  import { prefs } from '../lib/prefs.svelte';
  import Icon from '../components/Icon.svelte';
  import { ms } from '../lib/motion';
  import { storage, sync } from '../storage';
  import {
    autoAdvanceEdge,
    edgesFrom,
    pathTo,
    lichessAnalysisUrl,
    resolvePath,
    rootLine,
    setPositionNote,
    setPositionTags,
    type LineStop,
  } from '../core/course';
  import { formatSanLine, plyOf } from '../core/moves';
  import { turnOfKey } from '../core/fen-key';
  import { isTransposition, type Edge, type ExplorerDb } from '../core/types';
  import { buildRows, type ExplorerData } from '../core/explorer';
  import { analyseGames, filterGames, otbAccountIds, periodLabel, scorePct, type CourseGames } from '../core/games';
  import { myGames } from '../games/my-games.svelte';
  import { gamesHref, searchHref, settingsHref, trainHref, treeHref } from '../lib/router.svelte';
  import { counts as trainerCounts } from '../core/trainer';
  import type { Card } from '../core/srs';
  import { explorer } from '../explorer/client.svelte';

  interface Props {
    id: string;
    path: string[];
  }
  let { id, path }: Props = $props();

  let session = $state<CourseSession | undefined>();
  let notFound = $state(false);
  let flipped = $state(false);
  let direction = $state<1 | -1>(1);
  /** The focused view (Analyse / Play vs computer), if open. */
  let focus = $state<FocusRequest | undefined>();
  /** The row that owns the engine: the last one touched (first row by default). */
  let touchedRow = $state<string | undefined>();
  /** Set when a row is tapped so it can crossfade into the header board. */
  let advancingFrom = $state<string | undefined>();

  // A derived only notifies when the id string changes, not on every route change.
  const courseId = $derived(id);

  $effect(() => {
    const loadId = courseId;
    let cancelled = false;
    void storage.getCourse(loadId).then((c) => {
      if (cancelled) return;
      if (!c) {
        notFound = true;
        return;
      }
      session = new CourseSession(c);
      void storage.markStudied(loadId);
    });
    return () => {
      cancelled = true;
    };
  });

  onDestroy(() => {
    void session?.flush();
    session?.close();
  });

  /** Trainer cards, for the due/new counts on the Train button. */
  let cards = $state.raw<Record<string, Card>>({});
  $effect(() => {
    const cid = courseId;
    void sync.version; // cards may arrive from another device
    void storage.getCards(cid).then((c) => (cards = c));
  });
  const train = $derived.by(() => {
    if (!session || !view) return undefined;
    void session.rev;
    return trainerCounts(session.course, view.anchorKey, cards, new Date());
  });

  /** Your own games compared with this course (see My games). */
  let mine = $state.raw<CourseGames | undefined>();

  /** Explorer data for the anchor (undefined while loading or when the explorer is unavailable). */
  let explorerFor = $state<{ key: string; db: ExplorerDb; data: ExplorerData | undefined } | undefined>();
  const view = $derived.by(() => {
    if (!session) return undefined;
    void session.rev;
    const course = session.course;
    const resolved = resolvePath(course, path, session.book);
    const root = rootLine(course);
    const rootPly = plyOf(root.pos);
    const anchorKey = resolved.keys.at(-1)!;
    const lastEdge = resolved.edges.at(-1);
    const prevKey = resolved.keys.at(-2);
    // Other prepared repertoire moves when the last step was a repertoire move.
    const alternatives =
      lastEdge && prevKey && turnOfKey(prevKey) === course.side
        ? edgesFrom(course, prevKey).filter((e) => e.uci !== lastEdge.uci)
        : [];
    const ex =
      explorerFor && explorerFor.key === anchorKey && explorerFor.db === course.settings.explorerDb
        ? explorerFor.data
        : undefined;
    // Book moves and transpositions by popularity, then popular moves that are not in the repertoire.
    const mineHere = prefs.value.showMyGames ? mine?.positions.get(anchorKey) : undefined;
    const built = buildRows(
      course,
      anchorKey,
      ex,
      { gapCount: prefs.value.gapCount, minShare: 0.02 },
      session.book,
      mineHere?.moves,
    );
    // The positions from the root to the anchor, for the story of notes above each row's note.
    const rootSans = root.moves.map((m) => m.san);
    const lineStops: LineStop[] = [
      {
        key: resolved.keys[0]!,
        label: rootSans.length ? formatSanLine(rootSans.slice(-1), rootPly - 1) : 'Start position',
      },
      ...resolved.edges.map((e, i) => ({ key: e.to, label: formatSanLine([e.san], rootPly + i) })),
    ];
    return {
      course,
      resolved,
      lineStops,
      anchorKey,
      anchorPly: rootPly + resolved.edges.length,
      rootPly,
      rootSans,
      rows: [...built.rows, ...built.gaps],
      bookRows: built.rows.length,
      mineHere,
      stats: built.stats,
      explorer: ex,
      alternatives,
      validPath: resolved.edges.map((e) => e.uci),
    };
  });

  const anchorKeyNow = $derived(view?.anchorKey);
  const settingsNow = $derived.by(() => {
    if (!session) return undefined;
    void session.rev;
    return session.course.settings;
  });

  $effect(() => {
    const key = anchorKeyNow;
    const settings = settingsNow;
    if (!key || !settings) return;
    const db = settings.explorerDb;
    explorerFor = { key, db, data: explorer.peek(key, settings) };
    let cancelled = false;
    void explorer.get(key, $state.snapshot(settings)).then((data) => {
      if (!cancelled) explorerFor = { key, db, data };
    });
    return () => {
      cancelled = true;
    };
  });

  // Recompute "my games" only when the course's moves change (not on note edits).
  const graphSig = $derived.by(() => {
    if (!session) return '';
    void session.rev;
    let edges = 0;
    for (const list of Object.values(session.course.edges)) edges += list.length;
    return `${session.course.id}|${session.book.size}|${edges}`;
  });

  $effect(() => {
    void graphSig;
    void myGames.version;
    const filter = {
      speeds: prefs.value.gamesSpeeds,
      ratedOnly: prefs.value.gamesRatedOnly,
      period: prefs.value.gamesPeriod,
      from: prefs.value.gamesFrom,
      source: prefs.value.gamesSource,
    };
    const s = session;
    if (!s || !prefs.value.showMyGames) {
      mine = undefined;
      return;
    }
    let cancelled = false;
    void Promise.all([myGames.games(s.course.side), myGames.accounts()]).then(([all, accounts]) => {
      if (cancelled) return;
      const games = filterGames(all, { ...filter, otbAccounts: otbAccountIds(accounts) });
      mine = games.length ? analyseGames(s.course, games, s.book) : undefined;
    });
    return () => {
      cancelled = true;
    };
  });

  // Drop moves from the URL that are not (or no longer) in the book.
  $effect(() => {
    if (view && view.validPath.length !== path.length) router.go(courseHref(id, view.validPath), true);
  });

  const orientation = $derived.by((): 'white' | 'black' => {
    const side = session?.course.side ?? 'white';
    return flipped ? (side === 'white' ? 'black' : 'white') : side;
  });

  const anchorBoard = $derived(view ? boardState(view.anchorKey) : undefined);
  const anchorAnalyses = $derived.by(() => {
    if (!session || !view) return [];
    void session.rev;
    return session.course.analyses.filter((a) => a.fromKey === view.anchorKey);
  });
  const anchorData = $derived.by(() => {
    if (!session || !view) return undefined;
    void session.rev;
    return session.course.positions[view.anchorKey];
  });

  const [send, receive] = crossfade({
    duration: () => ms(320),
    easing: cubicOut,
    fallback: (node) => fade(node, { duration: ms(120) }),
  });

  /** "3. c4" for white moves, "e6" for black ones ("1... e5" if it opens the line). */
  function crumbLabel(san: string, ply: number, first: boolean): string {
    if (ply % 2 === 0 || first) return formatSanLine([san], ply);
    return san;
  }

  function go(newPath: string[], fromRow?: string) {
    advancingFrom = fromRow;
    direction = newPath.length >= path.length ? 1 : -1;
    router.go(courseHref(id, newPath));
    window.scrollTo({ top: 0, behavior: ms(1) ? 'smooth' : 'auto' });
  }

  function advance(edge: Edge) {
    if (!session || !view) return;
    const next = [...view.validPath, edge.uci];
    if (prefs.value.autoAdvance) {
      const auto = autoAdvanceEdge(session.course, edge.to);
      if (auto) next.push(auto.uci);
    }
    go(next, rowKey(view.anchorKey, edge.uci));
  }

  function back() {
    if (!view || view.validPath.length === 0) router.go(libraryHref());
    else go(view.validPath.slice(0, -1));
  }

  function switchAlternative(alt: Edge) {
    if (view) go([...view.validPath.slice(0, -1), alt.uci]);
  }

  /** The stored line (with numbers) that reaches a book position, e.g. "1. d4 d5 2. Nf3 Nf6". */
  function lineTo(key: string): string {
    if (!session || !view) return '';
    const path = pathTo(session.course, key);
    if (!path) return '';
    const sans = [...view.rootSans, ...path.map((e) => e.san)];
    return formatSanLine(sans, view.rootPly - view.rootSans.length);
  }

  const rowKey = (anchor: string, uci: string) => anchor + uci;
  const NEW_ROW = '#new';
  const activeRow = $derived.by(() => {
    if (!view) return undefined;
    if (touchedRow?.startsWith(view.anchorKey)) return touchedRow;
    const first = view.rows[0];
    return first ? rowKey(view.anchorKey, first.uci) : rowKey(view.anchorKey, NEW_ROW);
  });
</script>

{#if notFound}
  <main class="center">
    <p>Course not found.</p>
    <a class="button" href={libraryHref()}>Back to library</a>
  </main>
{:else if session && view && anchorBoard}
  <header class="course-header">
    <div class="bar">
      <button class="icon" onclick={back} aria-label="Back" title="Back" data-testid="back">←</button>
      <a class="title" href={libraryHref()} title="Library">{view.course.title}</a>
      <SyncBadge />
      <span class="save-state" data-state={session.saving} title="Save state">
        {session.saving === 'saved' ? 'Saved' : session.saving === 'pending' ? 'Saving…' : 'Not saved'}
      </span>
      <a class="button icon" href={searchHref()} aria-label="Search notes" title="Search notes">🔍</a>
      <button class="icon" onclick={() => (flipped = !flipped)} aria-label="Flip boards" title="Flip boards">⇅</button>
      {#if train && train.total > 0}
        <a
          class="button train"
          href={trainHref(id, view.validPath)}
          title="Train the moves from this position"
          data-testid="train-button"
        >
          Train{#if train.due + train.fresh > 0}<span class="count">{train.due} due · {train.fresh} new</span>{/if}
        </a>
      {/if}
      <a
        class="button"
        href={treeHref({ kind: 'course', id }, 'white', view.validPath)}
        title="This course as an opening tree, with your games and Lichess popularity"
        data-testid="tree-button"
      >
        Tree
      </a>
      <button
        class="engine-toggle"
        class:on={prefs.value.engine}
        onclick={() => prefs.set('engine', !prefs.value.engine)}
        aria-pressed={prefs.value.engine}
        title="Engine analysis of the active row"
        data-testid="engine-toggle"
      >
        Engine {prefs.value.engine ? 'on' : 'off'}
      </button>
      <details class="menu">
        <summary class="button icon" aria-label="Settings" title="Settings">☰</summary>
        <div class="menu-body">
          <label>
            <input
              type="checkbox"
              checked={prefs.value.autoAdvance}
              onchange={(e) => prefs.set('autoAdvance', e.currentTarget.checked)}
            /> Auto-advance through my main move
          </label>
          <label>
            <input
              type="checkbox"
              checked={prefs.value.showArrows}
              onchange={(e) => prefs.set('showArrows', e.currentTarget.checked)}
            /> Show arrows for prepared replies
          </label>
          <label class="between">
            Explorer database
            <select
              value={view.course.settings.explorerDb}
              onchange={(e) => {
                const db = e.currentTarget.value as ExplorerDb;
                session!.mutate((c) => (c.settings = { ...c.settings, explorerDb: db }));
              }}
              data-testid="explorer-db"
            >
              <option value="lichess">Lichess 1800–2200</option>
              <option value="masters">Masters</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={prefs.value.showMyGames}
              onchange={(e) => prefs.set('showMyGames', e.currentTarget.checked)}
            /> Show my results from my own games
          </label>
          <label>
            <input
              type="checkbox"
              checked={prefs.value.gapCount > 0}
              onchange={(e) => prefs.set('gapCount', e.currentTarget.checked ? 5 : 0)}
            /> Show popular moves not in my repertoire
          </label>
          <hr />
          <a class="button" href={settingsHref('course')} data-testid="all-settings">All settings…</a>
          {#if explorer.status === 'no-token'}
            <p class="hint">
              The explorer needs a Lichess token: add <code>LICHESS_TOKEN=…</code> to <code>frontend/.env.local</code> and
              restart the dev server.
            </p>
          {:else if explorer.status === 'rate-limited'}
            <p class="hint">Lichess asked us to slow down; explorer data resumes in a minute.</p>
          {:else if explorer.status === 'error'}
            <p class="hint">The explorer could not be reached. Rows use book order.</p>
          {/if}
        </div>
      </details>
    </div>

    <nav class="crumbs" aria-label="Current line" data-testid="breadcrumb">
      <button class="crumb" class:current={view.validPath.length === 0} onclick={() => go([])}>
        {view.rootSans.length ? formatSanLine(view.rootSans, view.rootPly - view.rootSans.length) : 'Start'}
      </button>
      {#each view.resolved.edges as e, i (i)}
        <button
          class="crumb"
          class:current={i === view.validPath.length - 1}
          onclick={() => go(view.validPath.slice(0, i + 1))}
        >
          {crumbLabel(e.san, view.rootPly + i, i === 0)}{#if isTransposition(e)}<span
              class="tp"
              title="Transposition: not stored in this move order"
            >
              ⇄
            </span>{/if}
        </button>
      {/each}
    </nav>
    {#if view.mineHere}
      <p class="opening" data-testid="anchor-mine">
        Your games here: <strong>{view.mineHere.games}</strong> · {scorePct(view.mineHere)}%
        <span class="muted">+{view.mineHere.win} ={view.mineHere.draw} −{view.mineHere.loss}</span>
        {#if periodLabel(prefs.value.gamesPeriod, prefs.value.gamesFrom)}
          <span class="muted">({periodLabel(prefs.value.gamesPeriod, prefs.value.gamesFrom)})</span>
        {/if}
        · <a href={gamesHref()}>report</a>
      </p>
    {/if}
    {#if view.explorer?.opening}
      <p class="opening" data-testid="opening">
        {view.explorer.opening.eco} · {view.explorer.opening.name}
        <span class="muted">· {view.explorer.total.toLocaleString()} games</span>
      </p>
    {/if}
  </header>

  <section class="anchor-wrap">
    <div class="anchor" class:collapsed={prefs.value.anchorCollapsed}>
      {#if !prefs.value.anchorCollapsed}
        {#key view.anchorKey}
          <div class="anchor-board" in:receive={{ key: 'anchor' }} onintroend={relayoutBoards}>
            <Board
              fen={anchorBoard.fen}
              {orientation}
              turnColor={anchorBoard.turnColor}
              check={anchorBoard.check}
              lastMove={uciSquares(view.resolved.edges.at(-1)?.uci)}
              viewOnly
              lazyMount={false}
              testid="anchor-board"
            />
          </div>
        {/key}
        <div class="anchor-notes">
          <NoteEditor
            label="This position"
            placeholder="Plans and ideas in this position…"
            value={anchorData?.note ?? ''}
            onsave={(t) => session!.mutate((c) => setPositionNote(c, view.anchorKey, t))}
            testid="anchor-note"
          />
          <TagMenu
            tags={anchorData?.tags ?? []}
            variant={prefs.value.rowLayout === 'rail' ? 'dots' : 'icons'}
            onchange={(tags) => session!.mutate((c) => setPositionTags(c, view.anchorKey, tags))}
          />
          {#if view.alternatives.length}
            <div class="alts">
              <span class="muted">Also prepared:</span>
              {#each view.alternatives as alt (alt.uci)}
                <button class="small" onclick={() => switchAlternative(alt)}>{alt.san}</button>
              {/each}
            </div>
          {/if}
          <div class="anchor-actions">
            <button
              class="small"
              onclick={() =>
                (focus = {
                  kind: 'analyse',
                  startFen: keyToFen(view.anchorKey, 0, Math.floor(view.anchorPly / 2) + 1),
                  line: [],
                })}
              data-testid="anchor-analyse"
            >
              Analyse
            </button>
            <button
              class="small"
              onclick={() =>
                (focus = {
                  kind: 'play',
                  startFen: keyToFen(view.anchorKey, 0, Math.floor(view.anchorPly / 2) + 1),
                  line: [],
                })}
              data-testid="anchor-play"
            >
              Play vs computer
            </button>
            {#each anchorAnalyses as a (a.id)}
              <button
                class="small chip"
                onclick={() => (focus = { kind: 'analyse', startFen: '', line: [], saved: a })}
                data-testid="anchor-analysis-chip"
              >
                <Icon name="analyse" size={13} />
                {a.title || 'analysis'}
              </button>
            {/each}
            <a class="lichess" href={lichessAnalysisUrl(view.anchorKey)} target="_blank" rel="noopener">
              Open in Lichess ↗
            </a>
          </div>
        </div>
      {/if}
      <button
        class="collapse small"
        onclick={() => prefs.set('anchorCollapsed', !prefs.value.anchorCollapsed)}
        aria-expanded={!prefs.value.anchorCollapsed}
      >
        {prefs.value.anchorCollapsed ? 'Show position ▾' : 'Hide ▴'}
      </button>
    </div>
  </section>

  <main class="rows" data-testid="rows">
    {#if view.bookRows === 0}
      <p class="empty" transition:fade={{ duration: ms(150) }}>
        No moves stored from here yet. Play one on the board below and add it to the course.
      </p>
    {/if}
    {#each view.rows as edge, i (rowKey(view.anchorKey, edge.uci))}
      <div
        class="row-wrap"
        animate:flip={{ duration: ms(260), easing: cubicOut }}
        in:fly={{ y: 28 * direction, duration: ms(240), delay: ms(140) + i * ms(45), easing: cubicOut }}
        out:send={{
          key: advancingFrom === rowKey(view.anchorKey, edge.uci) ? 'anchor' : rowKey(view.anchorKey, edge.uci),
        }}
      >
        <Row
          {session}
          anchorKey={view.anchorKey}
          anchorPath={view.validPath}
          anchorPly={view.anchorPly}
          lineStops={view.lineStops}
          {edge}
          stats={view.stats.get(edge.uci)}
          mine={view.mineHere?.moves.get(edge.uci)}
          explorer={view.explorer}
          {orientation}
          showArrows={prefs.value.showArrows}
          layout={prefs.value.rowLayout}
          onadvance={advance}
          ongohere={(p) => go(p)}
          {lineTo}
          analyse={prefs.value.engine && !focus && activeRow === rowKey(view.anchorKey, edge.uci)}
          onfocus={(r) => (focus = r)}
          onactivate={() => (touchedRow = rowKey(view.anchorKey, edge.uci))}
        />
      </div>
    {/each}
    {#key view.anchorKey}
      <div
        class="row-wrap"
        in:fly={{ y: 28 * direction, duration: ms(240), delay: ms(160) + view.rows.length * ms(45) }}
      >
        <Row
          {session}
          anchorKey={view.anchorKey}
          anchorPath={view.validPath}
          anchorPly={view.anchorPly}
          lineStops={view.lineStops}
          edge={null}
          {orientation}
          showArrows={prefs.value.showArrows}
          layout={prefs.value.rowLayout}
          ongohere={(p) => go(p)}
          {lineTo}
          analyse={prefs.value.engine && !focus && activeRow === rowKey(view.anchorKey, NEW_ROW)}
          onfocus={(r) => (focus = r)}
          onactivate={() => (touchedRow = rowKey(view.anchorKey, NEW_ROW))}
        />
      </div>
    {/key}
  </main>
{:else}
  <main class="center"><p class="muted">Loading…</p></main>
{/if}

{#if focus && session}
  <!-- One overlay; switching Play → Analyse swaps its content instead of opening a second overlay. -->
  <FocusView
    title={focus.kind === 'analyse' ? 'Analyse' : 'Play vs computer'}
    onclose={() => (focus = undefined)}
    testid="focus-view"
  >
    {#key focus}
      {#if focus.kind === 'analyse'}
        <AnalyseMode
          {session}
          startFen={focus.startFen}
          line={focus.line}
          saved={focus.saved}
          pgn={focus.pgn}
          orientation={session.course.side}
        />
      {:else}
        <PlayMode
          {session}
          startFen={focus.startFen}
          line={focus.line}
          onanalyse={(startFen, line) => (focus = { kind: 'analyse', startFen, line })}
        />
      {/if}
    {/key}
  </FocusView>
{/if}

<style>
  .course-header {
    position: sticky;
    top: 0;
    z-index: 10;
    background: var(--bg);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    border-bottom: 1px solid var(--border);
    padding: max(0.5rem, env(safe-area-inset-top)) 1rem 0.5rem;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    max-width: 72rem;
    margin: 0 auto;
  }
  .title {
    flex: 1;
    font-weight: 650;
    color: inherit;
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .train {
    font-size: 0.85rem;
    padding: 0 0.7rem;
    gap: 0.4rem;
  }
  .train .count {
    font-size: 0.75rem;
    color: var(--muted);
  }
  .engine-toggle {
    font-size: 0.85rem;
    padding: 0 0.7rem;
  }
  .engine-toggle.on {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
  .save-state {
    font-size: 0.8rem;
    color: var(--muted);
  }
  .save-state[data-state='error'] {
    color: var(--danger);
  }
  .menu {
    position: relative;
  }
  .menu summary {
    list-style: none;
  }
  .menu summary::-webkit-details-marker {
    display: none;
  }
  .menu-body {
    position: absolute;
    right: 0;
    top: calc(100% + 0.4rem);
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    width: 20rem;
    max-height: calc(100dvh - 6rem);
    overflow-y: auto;
    box-shadow: var(--shadow);
  }
  .menu-body label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 44px;
  }
  .opening {
    max-width: 72rem;
    margin: 0.1rem auto 0;
    font-size: 0.85rem;
  }
  .menu-body hr {
    width: 100%;
    margin: 0.2rem 0;
    border: 0;
    border-top: 1px solid var(--border);
  }
  .menu-body .between {
    justify-content: space-between;
  }
  .hint {
    margin: 0;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .crumbs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.1rem;
    max-width: 72rem;
    margin: 0.4rem auto 0;
  }
  .crumb {
    font: inherit;
    border: none;
    background: none;
    color: var(--muted);
    padding: 0.2rem 0.35rem;
    min-height: 36px;
    border-radius: 6px;
    cursor: pointer;
  }
  .tp {
    margin-left: 0.2rem;
    font-size: 0.75em;
    color: var(--transposition);
  }
  .crumb.current {
    color: var(--fg);
    font-weight: 650;
    background: var(--card);
  }
  .anchor-wrap {
    padding: 0 1rem;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.6rem;
  }
  .anchor {
    display: flex;
    gap: 1rem;
    align-items: flex-start;
    max-width: 72rem;
    margin: 0.5rem auto 0;
  }
  .anchor.collapsed {
    justify-content: flex-end;
    margin-top: 0;
  }
  .anchor-board {
    width: clamp(120px, 16vw, 180px);
    flex-shrink: 0;
  }
  .anchor-notes {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .alts {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
  }
  .anchor-actions {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .chip {
    border-color: var(--tag-review);
    color: var(--tag-review);
  }
  .lichess {
    font-size: 0.85rem;
    color: var(--accent);
  }
  .collapse {
    flex-shrink: 0;
  }
  .rows {
    max-width: 72rem;
    margin: 1rem auto 4rem;
    padding: 0 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }
  .empty,
  .muted {
    color: var(--muted);
  }
  .center {
    display: grid;
    place-items: center;
    gap: 1rem;
    min-height: 60vh;
  }
  @media (max-width: 700px) {
    .anchor-board {
      width: 110px;
    }
  }
</style>
