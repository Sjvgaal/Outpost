<script lang="ts">
  import { onDestroy } from 'svelte';
  import { flip } from 'svelte/animate';
  import { crossfade, fade, fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import Board from '../components/Board.svelte';
  import NoteEditor from '../components/NoteEditor.svelte';
  import TagChips from '../components/TagChips.svelte';
  import Row from '../components/Row.svelte';
  import { CourseSession } from '../lib/course-session.svelte';
  import { boardState, uciSquares } from '../lib/board-state';
  import { courseHref, libraryHref, router } from '../lib/router.svelte';
  import { prefs } from '../lib/prefs.svelte';
  import { ms } from '../lib/motion';
  import { storage } from '../storage';
  import {
    autoAdvanceEdge,
    edgesFrom,
    pathTo,
    transpositionMoves,
    lichessAnalysisUrl,
    resolvePath,
    rootLine,
    setPositionNote,
    setPositionTags,
  } from '../core/course';
  import { formatSanLine, plyOf } from '../core/moves';
  import { turnOfKey } from '../core/fen-key';
  import { isTransposition, type Edge } from '../core/types';

  interface Props {
    id: string;
    path: string[];
  }
  let { id, path }: Props = $props();

  let session = $state<CourseSession | undefined>();
  let notFound = $state(false);
  let flipped = $state(false);
  let direction = $state<1 | -1>(1);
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

  onDestroy(() => void session?.flush());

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
    return {
      course,
      resolved,
      anchorKey,
      anchorPly: rootPly + resolved.edges.length,
      rootPly,
      rootSans: root.moves.map((m) => m.san),
      // Stored moves first, then moves that transpose into positions covered elsewhere.
      rows: [...edgesFrom(course, anchorKey), ...transpositionMoves(course, anchorKey, session.book)],
      alternatives,
      validPath: resolved.edges.map((e) => e.uci),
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
      <span class="save-state" data-state={session.saving} title="Save state">
        {session.saving === 'saved' ? 'Saved' : session.saving === 'pending' ? 'Saving…' : 'Not saved'}
      </span>
      <button class="icon" onclick={() => (flipped = !flipped)} aria-label="Flip boards" title="Flip boards">⇅</button>
      <button class="icon" disabled title="Engine analysis arrives in phase 2" aria-label="Engine">⚙︎</button>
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
          <label class="disabled" title="Arrives in phase 2">
            Explorer database
            <select disabled><option>{view.course.settings.explorerDb}</option></select>
          </label>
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

    <div class="anchor" class:collapsed={prefs.value.anchorCollapsed}>
      {#if !prefs.value.anchorCollapsed}
        {#key view.anchorKey}
          <div class="anchor-board" in:receive={{ key: 'anchor' }}>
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
          <TagChips
            tags={anchorData?.tags ?? []}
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
          <a class="lichess" href={lichessAnalysisUrl(view.anchorKey)} target="_blank" rel="noopener">
            Open in Lichess ↗
          </a>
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
  </header>

  <main class="rows" data-testid="rows">
    {#if view.rows.length === 0}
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
          {edge}
          {orientation}
          showArrows={prefs.value.showArrows}
          onadvance={advance}
          ongohere={(p) => go(p)}
          {lineTo}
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
          edge={null}
          {orientation}
          showArrows={prefs.value.showArrows}
          ongohere={(p) => go(p)}
          {lineTo}
        />
      </div>
    {/key}
  </main>
{:else}
  <main class="center"><p class="muted">Loading…</p></main>
{/if}

<style>
  .course-header {
    position: sticky;
    top: 0;
    z-index: 10;
    background: color-mix(in srgb, var(--bg) 92%, transparent);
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
  .save-state {
    font-size: 0.8rem;
    color: var(--muted);
  }
  .save-state[data-state='error'] {
    color: #c53030;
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
    width: 18rem;
    box-shadow: 0 8px 28px rgb(0 0 0 / 0.18);
  }
  .menu-body label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 44px;
  }
  .menu-body label.disabled {
    color: var(--muted);
    justify-content: space-between;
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
    color: #6b46c1;
  }
  .crumb.current {
    color: var(--fg);
    font-weight: 650;
    background: var(--card);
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
    max-height: 180px;
    overflow: auto;
  }
  .alts {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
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
