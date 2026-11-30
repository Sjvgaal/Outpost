<script lang="ts">
  /**
   * Opening tree: what was played from each position, for your games, a course (with your
   * games and Lichess popularity), or a scouted player. Click a move (or play it on the
   * board) to go deeper; the address keeps the line, so back and forward work.
   */
  import type { Key } from 'chessground/types';
  import Board from '../components/Board.svelte';
  import Dialog from '../components/Dialog.svelte';
  import ResultBar from '../components/ResultBar.svelte';
  import { boardState, uciFromBoard, uciSquares, arrow } from '../lib/board-state';
  import { renderMarkdown } from '../lib/markdown';
  import { prefs } from '../lib/prefs.svelte';
  import { toasts } from '../lib/toast.svelte';
  import { courseHref, libraryHref, router, treeHref, type TreeSource } from '../lib/router.svelte';
  import { storage, type CourseSummary } from '../storage';
  import { newId, reachableKeys, rootLine } from '../core/course';
  import { positionKey, type PositionKey } from '../core/fen-key';
  import { formatSanLine, moveFromUci, playLegal, plyOf, startPosition } from '../core/moves';
  import {
    filterGames,
    otbAccountIds,
    periodLabel,
    scorePct,
    SPEEDS,
    type GameAccount,
    type GameRecord,
    type GamesPeriod,
    type Speed,
    type Tally,
  } from '../core/games';
  import { courseTreeRows, treeMoves, type GameTree } from '../core/tree';
  import type { ExplorerData } from '../core/explorer';
  import type { Course, Side } from '../core/types';
  import { myGames } from '../games/my-games.svelte';
  import { gameSync } from '../games/sync.svelte';
  import { buildTree } from '../games/trees';
  import { explorer } from '../explorer/client.svelte';

  interface Props {
    source?: TreeSource;
    color: Side;
    path: string[];
  }
  let { source, color, path }: Props = $props();

  // Without a source: the last tree, else your own games as White.
  $effect(() => {
    if (!source) router.go(prefs.value.treeLast || treeHref({ kind: 'me' }, 'white'), true);
  });
  // Remember where we are, so "Opening tree" opens here next time.
  $effect(() => {
    if (source && location.hash !== prefs.value.treeLast) prefs.set('treeLast', location.hash);
  });

  // ---------------------------------------------------------------- sources
  let courses = $state.raw<CourseSummary[]>([]);
  let accounts = $state.raw<GameAccount[]>([]);
  void storage.listCourses().then((c) => (courses = c));
  void gameSync.refresh();
  $effect(() => {
    void myGames.version;
    void myGames.accounts().then((a) => (accounts = a));
  });
  const scouts = $derived(accounts.filter((a) => a.scout));
  const player = $derived(source?.kind === 'player' ? accounts.find((a) => a.id === source.id) : undefined);

  let course = $state.raw<Course | undefined>();
  const courseId = $derived(source?.kind === 'course' ? source.id : undefined);
  $effect(() => {
    const id = courseId;
    course = undefined;
    if (id) void storage.getCourse(id).then((c) => (course = c));
  });
  const book = $derived(course ? reachableKeys(course) : undefined);
  /** The side the tree is seen from: the course's side, or the chosen colour. */
  const side = $derived<Side>(course ? course.side : color);

  const sourceValue = $derived(
    !source
      ? ''
      : source.kind === 'me'
        ? 'me'
        : source.kind === 'course'
          ? `course:${source.id}`
          : `player:${source.id}`,
  );
  function pickSource(v: string) {
    if (v === 'lookup') {
      lookupOpen = true;
      return;
    }
    const [kind, id] = v.split(/:(.*)/s) as [string, string | undefined];
    const next: TreeSource =
      kind === 'course'
        ? { kind: 'course', id: id! }
        : kind === 'player'
          ? { kind: 'player', id: id! }
          : { kind: 'me' };
    router.go(treeHref(next, color));
  }
  const setColor = (c: Side) => source && router.go(treeHref(source, c, path), true);

  // ---------------------------------------------------------------- the line
  /** Positions along the path (the start included), and the SAN moves. */
  const line = $derived.by(() => {
    const start = course ? rootLine(course).pos : startPosition();
    let pos = start;
    const keys: PositionKey[] = [positionKey(pos)];
    const sans: string[] = [];
    const ucis: string[] = [];
    for (const uci of path) {
      const move = moveFromUci(pos, uci);
      if (!move) break;
      const r = playLegal(pos, move);
      pos = r.pos;
      keys.push(r.played.to);
      sans.push(r.played.san);
      ucis.push(r.played.uci);
    }
    // A course starts after its root moves (e.g. 1.d4): the "start" button names them.
    const root = course ? rootLine(course).moves.map((m) => m.san) : [];
    const startLabel = root.length ? formatSanLine(root, plyOf(start) - root.length) : 'Start';
    return { pos, keys, sans, ucis, startPly: plyOf(start), startLabel };
  });
  const key = $derived(line.keys.at(-1)!);
  const board = $derived(boardState(key, line.pos));
  // Drop moves from the address that are not legal (e.g. after switching course).
  $effect(() => {
    if (source && (source.kind !== 'course' || course) && line.ucis.length < path.length)
      router.go(treeHref(source, color, line.ucis), true);
  });

  const go = (ucis: readonly string[]) => source && router.go(treeHref(source, color, ucis));
  const play = (uci: string) => go([...line.ucis, uci]);
  function onmove(orig: Key, dest: Key) {
    const uci = uciFromBoard(line.pos, orig, dest);
    if (uci) play(uci);
  }

  // ---------------------------------------------------------------- games and tree
  let games = $state.raw<GameRecord[] | undefined>();
  $effect(() => {
    void myGames.version;
    const s = source;
    const filter = {
      speeds: prefs.value.gamesSpeeds,
      ratedOnly: prefs.value.gamesRatedOnly,
      period: prefs.value.gamesPeriod,
      from: prefs.value.gamesFrom,
    };
    const gameSource = prefs.value.gamesSource;
    const s2 = side;
    const c = course;
    if (!s || (s.kind === 'course' && !c)) return;
    let cancelled = false;
    games = undefined;
    const load =
      s.kind === 'player'
        ? myGames.accountGames(s.id).then((all) => filterGames(all, filter).filter((g) => g.myColor === s2))
        : Promise.all([myGames.games(s2), myGames.accounts()]).then(([all, accs]) =>
            filterGames(all, { ...filter, source: gameSource, otbAccounts: otbAccountIds(accs) }),
          );
    void load.then((g) => {
      if (!cancelled) games = g;
    });
    return () => {
      cancelled = true;
    };
  });

  let tree = $state.raw<GameTree | undefined>();
  let building = $state(false);
  $effect(() => {
    const g = games;
    if (!g) return;
    const sig = [
      sourceValue,
      side,
      myGames.version,
      prefs.value.gamesSpeeds.join(),
      prefs.value.gamesRatedOnly,
      prefs.value.gamesPeriod,
      prefs.value.gamesFrom,
      prefs.value.gamesSource,
      g.length,
    ].join('|');
    let cancelled = false;
    building = true;
    void buildTree(sig, g, () => cancelled).then((t) => {
      if (cancelled || !t) return;
      tree = t;
      building = false;
    });
    return () => {
      cancelled = true;
    };
  });

  const here = $derived(tree?.get(key));

  // Lichess popularity, for course trees.
  let explored = $state.raw<{ key: PositionKey; data: ExplorerData | undefined } | undefined>();
  $effect(() => {
    const c = course;
    const k = key;
    if (!c) return;
    let cancelled = false;
    void explorer.get(k, c.settings).then((data) => {
      if (!cancelled) explored = { key: k, data };
    });
    return () => {
      cancelled = true;
    };
  });
  const ex = $derived(explored?.key === key ? explored.data : undefined);

  const courseRows = $derived(course && book ? courseTreeRows(course, key, book, tree, ex) : []);
  const playerRows = $derived(tree ? treeMoves(tree, key) : []);
  const courseNote = $derived(course?.positions[key]?.note ?? '');
  const inBook = $derived(!!book?.has(key));
  /** The course page at this position, when every step is in the book. */
  const courseLink = $derived(course && line.keys.every((k) => book?.has(k)) ? courseHref(course.id, line.ucis) : '');

  const shapes = $derived.by(() => {
    const top = course ? (courseRows.find((r) => r.main) ?? courseRows.find((r) => r.book)) : playerRows[0];
    return top ? [arrow(top.uci)] : [];
  });

  // Arrow keys: back one move, or follow the most played (or main) move.
  function onkeydown(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || lookupOpen) return;
    if (e.key === 'ArrowLeft' && line.ucis.length) go(line.ucis.slice(0, -1));
    else if (e.key === 'ArrowRight') {
      const next = course ? courseRows[0] : playerRows[0];
      if (next) play(next.uci);
    } else return;
    e.preventDefault();
  }

  // ---------------------------------------------------------------- filters
  function toggleSpeed(s: Speed) {
    const cur = prefs.value.gamesSpeeds;
    prefs.set('gamesSpeeds', cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]);
  }
  function setPeriod(p: GamesPeriod) {
    if (p === 'custom' && !prefs.value.gamesFrom) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a throwaway local
      const d = new Date();
      d.setFullYear(d.getFullYear() - 1);
      prefs.set('gamesFrom', d.toISOString().slice(0, 10));
    }
    prefs.set('gamesPeriod', p);
  }

  // ---------------------------------------------------------------- look up a player
  let lookupOpen = $state(false);
  let lookupSite = $state<'lichess' | 'chesscom'>('lichess');
  let lookupName = $state('');
  let lookupMonths = $state('12');

  async function lookUp() {
    const name = lookupName.trim();
    if (!name) return;
    const same = accounts.find((a) => a.site === lookupSite && a.username.toLowerCase() === name.toLowerCase());
    if (same) {
      lookupOpen = false;
      if (same.scout) router.go(treeHref({ kind: 'player', id: same.id }, color));
      else toasts.show(`${same.username} is one of your own accounts: their games are under “Your games”.`);
      return;
    }
    const acc: GameAccount = {
      id: newId(),
      site: lookupSite,
      username: name,
      scout: true,
      addedAt: new Date().toISOString(),
      gameCount: 0,
    };
    if (lookupMonths !== 'all') {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a throwaway local
      const d = new Date();
      d.setMonth(d.getMonth() - Number(lookupMonths));
      acc.since = d.getTime();
    }
    try {
      await storage.putAccount(acc);
    } catch (e) {
      toasts.error(
        e instanceof TypeError ? 'Your server cannot be reached; try again when you are online.' : String(e),
      );
      return;
    }
    lookupOpen = false;
    lookupName = '';
    myGames.invalidate();
    router.go(treeHref({ kind: 'player', id: acc.id }, color));
    void gameSync.sync(acc).catch((e: Error) => toasts.error(e.message));
  }

  async function removePlayer(a: GameAccount) {
    if (!confirm(`Remove ${a.username} and their ${a.gameCount} downloaded games?`)) return;
    gameSync.cancel(a.id);
    await storage.deleteAccount(a.id);
    myGames.invalidate();
    router.go(treeHref({ kind: 'me' }, color));
  }

  // ---------------------------------------------------------------- formatting
  const pct = (t: Tally) => `${scorePct(t)}%`;
  const share = (n: number, of: number | undefined) => (of ? `${Math.round((n / of) * 100)}%` : '');
  const dateOf = (iso: string) => new Date(iso).toLocaleDateString();
  const siteName = (s: string) => (s === 'lichess' ? 'Lichess' : 'Chess.com');
  const period = $derived(periodLabel(prefs.value.gamesPeriod, prefs.value.gamesFrom));
  const progress = $derived(player ? gameSync.progress[player.id] : undefined);
  const who = $derived(
    source?.kind === 'player' ? (player?.username ?? 'This player') : source?.kind === 'course' ? 'You' : 'You',
  );
</script>

<svelte:window {onkeydown} />

<header class="t-header">
  <a class="button icon" href={libraryHref()} aria-label="Library">←</a>
  <h1>Opening tree</h1>
  <select value={sourceValue} onchange={(e) => pickSource(e.currentTarget.value)} data-testid="tree-source">
    <option value="me">Your games</option>
    {#if courses.length}
      <optgroup label="Courses (with your games)">
        {#each courses as c (c.id)}
          <option value="course:{c.id}">{c.title} ({c.side === 'white' ? 'White' : 'Black'})</option>
        {/each}
      </optgroup>
    {/if}
    {#if scouts.length}
      <optgroup label="Scouted players">
        {#each scouts as a (a.id)}
          <option value="player:{a.id}">{a.username} ({siteName(a.site)})</option>
        {/each}
      </optgroup>
    {/if}
    <option value="lookup">+ Look up a player…</option>
  </select>
  {#if !course}
    <div class="segmented" role="group" aria-label="Colour">
      {#each [['white', 'As White'], ['black', 'As Black']] as const as [c, label] (c)}
        <button class:on={color === c} aria-pressed={color === c} onclick={() => setColor(c)} data-testid="tree-{c}">
          {label}
        </button>
      {/each}
    </div>
  {/if}
</header>

<main class="tree" data-testid="tree">
  <div class="filters">
    {#each SPEEDS as s (s)}
      <button class="chip" class:on={prefs.value.gamesSpeeds.includes(s)} onclick={() => toggleSpeed(s)}>{s}</button>
    {/each}
    <select value={prefs.value.gamesPeriod} onchange={(e) => setPeriod(e.currentTarget.value as GamesPeriod)}>
      <option value="all">All time</option>
      <option value="3">Last 3 months</option>
      <option value="6">Last 6 months</option>
      <option value="12">Last 12 months</option>
      <option value="24">Last 24 months</option>
      <option value="custom">Since a date…</option>
    </select>
    {#if prefs.value.gamesPeriod === 'custom'}
      <input
        type="date"
        value={prefs.value.gamesFrom}
        max={new Date().toISOString().slice(0, 10)}
        onchange={(e) => prefs.set('gamesFrom', e.currentTarget.value)}
      />
    {/if}
    <span class="muted small">The same filters as My games.</span>
  </div>

  {#if player}
    <div class="player" data-testid="tree-player">
      <strong>{player.username}</strong>
      <span class="muted small">
        {siteName(player.site)} ·
        {#if progress?.running}
          {progress.message} {progress.fetched.toLocaleString()} new games…
        {:else}
          {player.gameCount.toLocaleString()} games{player.since
            ? ` since ${new Date(player.since).toLocaleDateString()}`
            : ''}{progress?.error ? ` · ${progress.error}` : ''}
        {/if}
      </span>
      <span class="spacer"></span>
      {#if !progress?.running}
        <button class="small" onclick={() => gameSync.sync(player).catch((e: Error) => toasts.error(e.message))}>
          Update
        </button>
      {/if}
      <button class="small danger" onclick={() => removePlayer(player)}>Remove</button>
    </div>
  {/if}

  <div class="layout">
    <div class="board-col">
      <div class="board">
        <Board
          fen={board.fen}
          orientation={side}
          turnColor={board.turnColor}
          dests={board.dests}
          check={board.check}
          lastMove={uciSquares(line.ucis.at(-1))}
          {shapes}
          {onmove}
          lazyMount={false}
          testid="tree-board"
        />
      </div>
      <nav class="crumbs" aria-label="Line" data-testid="tree-line">
        <button class="small" onclick={() => go([])} disabled={!line.ucis.length}>{line.startLabel}</button>
        {#each line.sans as san, i (i)}
          <button class="ply" class:current={i === line.sans.length - 1} onclick={() => go(line.ucis.slice(0, i + 1))}>
            {formatSanLine([san], line.startPly + i)}
          </button>
        {/each}
      </nav>
      {#if course}
        <section class="note">
          {#if courseNote}
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised with DOMPurify in renderMarkdown -->
            <div class="md">{@html renderMarkdown(courseNote)}</div>
          {:else}
            <p class="muted small">{inBook ? 'No note on this position.' : 'This position is not in the course.'}</p>
          {/if}
          {#if courseLink}<a href={courseLink} data-testid="tree-open-course">Open in the course →</a>{/if}
        </section>
      {/if}
    </div>

    <section class="moves card">
      <div class="summary" data-testid="tree-summary">
        {#if here}
          <span><strong>{here.games.toLocaleString()}</strong> {here.games === 1 ? 'game' : 'games'}</span>
          <ResultBar tally={here} labels />
          <span class="muted small">
            {who === 'You' ? 'your' : `${who}'s`} score {pct(here)} as {side}{period ? `, ${period}` : ''}
          </span>
        {:else if !games || building}
          <span class="muted">Building the tree…</span>
        {:else}
          <span class="muted">
            {games.length ? 'No games reached this position.' : 'No games yet for this tree and these filters.'}
          </span>
        {/if}
      </div>

      {#if course}
        <table class="t" data-testid="tree-moves">
          <thead>
            <tr><th>Move</th><th></th><th>Your games</th><th></th><th>Score</th><th>Lichess</th></tr>
          </thead>
          <tbody>
            {#each courseRows as r (r.uci)}
              <tr
                class:off={!r.book && !r.transposition}
                onclick={() => play(r.uci)}
                data-testid="tree-move"
                data-san={r.san}
              >
                <td class="san">
                  <button class="link" onclick={(e) => (e.stopPropagation(), play(r.uci))}>
                    {formatSanLine([r.san], line.startPly + line.sans.length)}
                  </button>
                </td>
                <td class="badges">
                  {#if r.main}<span class="badge main">★ main</span>
                  {:else if r.book}<span class="badge">book</span>
                  {:else if r.transposition}<span class="badge tp">transposes</span>
                  {:else}<span class="badge gap">not in course</span>{/if}
                </td>
                <td class="num">{r.mine?.games ?? ''}</td>
                <td class="bar">
                  {#if r.mine}<ResultBar tally={r.mine} />{/if}
                </td>
                <td class="num">{r.mine ? pct(r.mine) : ''}</td>
                <td class="num muted">{r.share !== undefined ? `${Math.round(r.share * 100)}%` : ''}</td>
              </tr>
            {:else}
              <tr>
                <td colspan="6" class="muted">No moves from here: not in the course, your games or the explorer.</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <table class="t" data-testid="tree-moves">
          <thead>
            <tr><th>Move</th><th>Games</th><th></th><th></th><th>Score</th><th>Last played</th></tr>
          </thead>
          <tbody>
            {#each playerRows as m (m.uci)}
              <tr onclick={() => play(m.uci)} data-testid="tree-move" data-san={m.san}>
                <td class="san">
                  <button class="link" onclick={(e) => (e.stopPropagation(), play(m.uci))}>
                    {formatSanLine([m.san], line.startPly + line.sans.length)}
                  </button>
                </td>
                <td class="num">{m.games.toLocaleString()}</td>
                <td class="num muted">{share(m.games, here?.games)}</td>
                <td class="bar"><ResultBar tally={m} /></td>
                <td class="num">{pct(m)}</td>
                <td class="muted small">{dateOf(m.last)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
      <p class="muted small hint">
        Click a move or play one on the board; ← and → step back and follow the most played move. Positions are matched
        by position, so other move orders count too.
      </p>
    </section>
  </div>
</main>

<Dialog open={lookupOpen} onclose={() => (lookupOpen = false)} title="Look up a player" testid="lookup-dialog">
  <p class="muted small">
    Downloads the player's public games for their opening tree. They are kept as a scouted player (Settings → Game
    accounts) and never count as your games.
  </p>
  <label class="field">
    <span>Site</span>
    <select bind:value={lookupSite} data-testid="lookup-site">
      <option value="lichess">Lichess</option>
      <option value="chesscom">Chess.com</option>
    </select>
  </label>
  <label class="field">
    <span>Username</span>
    <input
      bind:value={lookupName}
      autocapitalize="off"
      autocomplete="off"
      spellcheck="false"
      data-testid="lookup-username"
    />
  </label>
  <label class="field">
    <span>Games from</span>
    <select bind:value={lookupMonths} data-testid="lookup-months">
      <option value="3">the last 3 months</option>
      <option value="6">the last 6 months</option>
      <option value="12">the last 12 months</option>
      <option value="24">the last 2 years</option>
      <option value="all">all time</option>
    </select>
  </label>
  {#snippet actions()}
    <button onclick={() => (lookupOpen = false)}>Cancel</button>
    <button class="primary" onclick={lookUp} disabled={!lookupName.trim()} data-testid="lookup-go">Look up</button>
  {/snippet}
</Dialog>

<style>
  .t-header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    max-width: 76rem;
    margin: 0 auto;
    padding: max(1rem, env(safe-area-inset-top)) 1rem 0.5rem;
    flex-wrap: wrap;
  }
  h1 {
    margin: 0 0.4rem 0 0;
    font-size: 1.6rem;
  }
  .t-header select {
    min-height: 40px;
    max-width: 22rem;
  }
  .tree {
    max-width: 76rem;
    margin: 0.25rem auto 4rem;
    padding: 0 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .filters,
  .player {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .player {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.5rem 0.75rem;
  }
  .spacer {
    flex: 1;
  }
  .segmented {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 2px;
    background: var(--bg);
  }
  .segmented button {
    border: 0;
    background: none;
    border-radius: 999px;
    min-height: 34px;
    padding: 0 0.9rem;
    font-size: 0.88rem;
    color: var(--muted);
  }
  .segmented button.on {
    background: var(--accent);
    color: var(--on-accent);
  }
  .chip {
    font-size: 0.8rem;
    border-radius: 999px;
    padding: 0.2rem 0.7rem;
    min-height: 32px;
    color: var(--muted);
  }
  .chip.on {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(260px, 420px) minmax(0, 1fr);
    gap: 1.25rem;
    align-items: start;
  }
  @media (max-width: 820px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
    .board-col {
      max-width: 460px;
      width: 100%;
      margin: 0 auto;
    }
  }
  .board-col {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  .crumbs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.15rem;
    align-items: center;
  }
  .ply {
    border: 0;
    background: none;
    padding: 0.15rem 0.35rem;
    min-height: 30px;
    font-size: 0.9rem;
    border-radius: 6px;
  }
  .ply.current {
    background: var(--card);
    font-weight: 600;
  }
  .note a {
    color: var(--link);
    text-decoration: none;
  }
  .note {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.6rem 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .md {
    font-size: 0.92rem;
    line-height: 1.55;
  }
  .md :global(p) {
    margin: 0 0 0.4rem;
  }
  .md :global(p:last-child) {
    margin: 0;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 0.8rem 1rem;
    min-width: 0;
  }
  .moves {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    overflow-x: auto;
  }
  .summary {
    display: grid;
    grid-template-columns: auto minmax(6rem, 14rem) auto;
    gap: 0.75rem;
    align-items: center;
  }
  .t {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.92rem;
  }
  .t th {
    text-align: left;
    color: var(--muted);
    font-weight: 500;
    font-size: 0.8rem;
    border-bottom: 1px solid var(--border);
    padding: 0.3rem 0.4rem;
  }
  .t td {
    padding: 0.4rem;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
    vertical-align: middle;
  }
  .t tbody tr {
    cursor: pointer;
  }
  .t tbody tr:hover {
    background: var(--bg);
  }
  .t tr.off td {
    color: var(--muted);
  }
  .san {
    white-space: nowrap;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    min-height: 32px;
    font: inherit;
    font-weight: 600;
    color: var(--fg);
  }
  .off .link {
    font-weight: 500;
    color: var(--muted);
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .bar {
    width: 30%;
    min-width: 5rem;
  }
  .badge {
    font-size: 0.72rem;
    padding: 0.05rem 0.45rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--muted);
    white-space: nowrap;
  }
  .badge.main {
    border-color: var(--accent);
    color: var(--accent);
  }
  .badge.tp {
    border-color: var(--transposition);
    color: var(--transposition);
  }
  .badge.gap {
    border-style: dashed;
  }
  .muted {
    color: var(--muted);
    margin: 0;
  }
  .small {
    font-size: 0.85rem;
  }
  .hint {
    margin-top: 0.2rem;
  }
</style>
