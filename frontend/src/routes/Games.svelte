<script lang="ts">
  /**
   * My games: how you score (per colour and per opening), your repertoire check, your
   * over-the-board events, and all your games at the bottom. Accounts live in Settings.
   */
  import FocusView from '../components/FocusView.svelte';
  import AnalyseMode from '../components/AnalyseMode.svelte';
  import GameViewer from '../components/GameViewer.svelte';
  import ResultBar from '../components/ResultBar.svelte';
  import PgnGamesDialog from '../components/PgnGamesDialog.svelte';
  import OtbGameDialog from '../components/OtbGameDialog.svelte';
  import { storage, type CourseSummary } from '../storage';
  import { pathTo, reachableKeys, rootLine } from '../core/course';
  import {
    analyseGames,
    averageOpponent,
    filterGames,
    groupDepartures,
    groupEvents,
    openingStats,
    otbAccountIds,
    outcomeOf,
    overview,
    performanceRating,
    periodLabel,
    replayGame,
    scorePct,
    SPEEDS,
    NO_EVENT,
    type CourseGames,
    type DepartureGroup,
    type FamilyStats,
    type GameAccount,
    type GameCheck,
    type GameRecord,
    type GameSource,
    type GamesPeriod,
    type Results,
    type Speed,
    type Tally,
  } from '../core/games';
  import type { Opening } from '../core/openings';
  import { formatSanLine, plyOf } from '../core/moves';
  import type { Course, Side } from '../core/types';
  import { myGames } from '../games/my-games.svelte';
  import { nameGames } from '../games/opening-names';
  import { CourseSession } from '../lib/course-session.svelte';
  import { courseHref, libraryHref, settingsHref, treeHref } from '../lib/router.svelte';
  import { prefs } from '../lib/prefs.svelte';
  import { toasts } from '../lib/toast.svelte';
  import { tick } from 'svelte';

  // ---------------------------------------------------------------- data
  let all = $state.raw<GameRecord[]>([]);
  let accounts = $state.raw<GameAccount[]>([]);
  let loaded = $state(false);
  /** Opening names per game id (computed after the games load). */
  let names = $state.raw<Map<string, Opening>>(new Map());

  $effect(() => {
    void myGames.version;
    let cancelled = false;
    void Promise.all([myGames.all(), myGames.accounts()]).then(async ([games, accs]) => {
      if (cancelled) return;
      all = games;
      accounts = accs;
      loaded = true;
      const n = await nameGames(games, () => cancelled);
      if (!cancelled) names = n;
    });
    return () => {
      cancelled = true;
    };
  });

  const otbIds = $derived(otbAccountIds(accounts));
  const filter = $derived({
    speeds: prefs.value.gamesSpeeds,
    ratedOnly: prefs.value.gamesRatedOnly,
    period: prefs.value.gamesPeriod,
    from: prefs.value.gamesFrom,
    source: prefs.value.gamesSource,
    otbAccounts: otbIds,
  });
  /** The games every statistic on this page uses. */
  const games = $derived(filterGames(all, filter));
  const summary = $derived(overview(games));
  const openings = $derived(
    names.size ? openingStats(games, (g) => names.get(g.id) ?? { family: 'Other openings', variation: '' }) : undefined,
  );
  const events = $derived(groupEvents(filterGames(all, { ...filter, source: 'otb' })));
  const hasOtb = $derived(otbIds.size > 0);
  const period = $derived(periodLabel(prefs.value.gamesPeriod, prefs.value.gamesFrom));

  function setSource(s: GameSource) {
    prefs.set('gamesSource', s);
    openingFilter = undefined;
  }

  function setPeriod(p: GamesPeriod) {
    // Starting a custom period: default to a year ago, so the date field is never empty.
    if (p === 'custom' && !prefs.value.gamesFrom) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a throwaway local
      const d = new Date();
      d.setFullYear(d.getFullYear() - 1);
      prefs.set('gamesFrom', d.toISOString().slice(0, 10));
    }
    prefs.set('gamesPeriod', p);
  }

  function toggleSpeed(s: Speed) {
    const cur = prefs.value.gamesSpeeds;
    prefs.set('gamesSpeeds', cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]);
  }

  // ---------------------------------------------------------------- formatting
  const pct = (t: Tally) => `${scorePct(t)}%`;
  const wdl = (t: Tally) => `+${t.win} =${t.draw} −${t.loss}`;
  /** Points as on a crosstable: 3½. */
  function points(t: Tally): string {
    const p = t.win + t.draw / 2;
    const whole = Math.floor(p);
    return p % 1 ? `${whole || ''}½` : String(whole);
  }
  const dateOf = (iso: string) => new Date(iso).toLocaleDateString();
  const opponentOf = (g: GameRecord) => (g.myColor === 'white' ? g.black : g.white);
  const opponentLabel = (g: GameRecord) => {
    const p = opponentOf(g);
    return `${p.name}${p.rating ? ` (${p.rating})` : ''}`;
  };
  const openingLabel = (g: GameRecord) => {
    const o = names.get(g.id);
    return o ? `${o.family}${o.variation ? `: ${o.variation}` : ''}` : '';
  };
  const kindOf = (g: GameRecord) =>
    otbIds.has(g.accountId)
      ? 'OTB'
      : `${g.site === 'lichess' ? 'Lichess' : g.site === 'chesscom' ? 'Chess.com' : 'PGN'} · ${g.speed}`;

  // ---------------------------------------------------------------- openings
  /** Expanded opening families, `${color}|${family}`. */
  let expanded = $state<Record<string, boolean>>({});
  let showAllFamilies = $state<Record<Side, boolean>>({ white: false, black: false });
  const FAMILIES_SHOWN = 8;
  /** Restrict the game list to one opening (family, or one of its variations). */
  let openingFilter = $state<{ color: Side; family: string; variation?: string } | undefined>();

  async function showGames(color: Side, family: string, variation?: string) {
    openingFilter = { color, family, variation };
    shown = 50;
    await tick();
    document.getElementById('games-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------------------------------------------------------------- repertoire check
  let courses = $state<CourseSummary[]>([]);
  let courseId = $state<string | undefined>();
  let course = $state.raw<Course | undefined>();
  let report = $state.raw<CourseGames | undefined>();
  let groups = $state.raw<DepartureGroup[]>([]);
  let computing = $state(false);

  void storage.listCourses().then((c) => {
    courses = c;
    courseId ??= c[0]?.id;
  });

  $effect(() => {
    const id = courseId;
    if (!id) return;
    void storage.getCourse(id).then((c) => (course = c));
  });

  $effect(() => {
    const c = course;
    const mine = games;
    if (!c || !loaded) return;
    computing = true;
    // Yield first, so changing a filter repaints before the (possibly long) comparison.
    const t = setTimeout(() => {
      const r = analyseGames(
        c,
        mine.filter((g) => g.myColor === c.side),
        reachableKeys(c),
      );
      report = r;
      groups = groupDepartures(r.checks);
      computing = false;
    });
    return () => clearTimeout(t);
  });

  const checkById = $derived(new Map((report?.checks ?? []).map((c) => [c.game.id, c])));
  const inCourse = $derived((report?.checks ?? []).filter((c) => c.inCourse));
  const counts = $derived({
    me: inCourse.filter((c) => c.left?.by === 'me').length,
    opp: inCourse.filter((c) => c.left?.by === 'opponent').length,
    end: inCourse.filter((c) => c.endOfBook).length,
    avgDepth: inCourse.length ? inCourse.reduce((s, c) => s + c.bookPlies, 0) / inCourse.length : 0,
  });

  /** The stored line to a book position, with numbers. */
  function lineTo(key: string): string {
    if (!course) return '';
    const root = rootLine(course).moves.map((m) => m.san);
    const path = pathTo(course, key)?.map((e) => e.san) ?? [];
    return formatSanLine([...root, ...path], plyOf(rootLine(course).pos) - root.length) || 'start';
  }

  /** Course page at the last book position, following the game's own move order. */
  function openPosition(c: GameCheck): string {
    if (!course || c.rootPly === undefined) return libraryHref();
    const end = c.left?.ply ?? c.endOfBook?.ply ?? c.rootPly + c.bookPlies;
    const { ucis } = replayGame(c.game);
    return courseHref(course.id, ucis.slice(c.rootPly, end));
  }

  function openGroup(g: DepartureGroup): string {
    if (!course) return libraryHref();
    return courseHref(course.id, pathTo(course, g.fromKey)?.map((e) => e.uci) ?? []);
  }

  // ---------------------------------------------------------------- game list
  let shown = $state(50);
  const listed = $derived.by(() => {
    const f = openingFilter;
    const list = f
      ? games.filter((g) => {
          if (g.myColor !== f.color) return false;
          const o = names.get(g.id);
          return o?.family === f.family && (!f.variation || o.variation === f.variation);
        })
      : games;
    return [...list].sort((a, b) => b.playedAt.localeCompare(a.playedAt));
  });

  // ---------------------------------------------------------------- view / analyse / remove
  let focus = $state<
    | { kind: 'view'; session?: CourseSession; check: GameCheck }
    | { kind: 'analyse'; session: CourseSession; startFen: string; line: string[]; side: 'white' | 'black' }
    | undefined
  >();

  /** Open a game; compared with the selected course when you played its side. */
  function view(g: GameRecord) {
    const c = course && course.side === g.myColor ? course : undefined;
    const check: GameCheck = (c && (checkById.get(g.id) ?? analyseGames(c, [g]).checks[0])) || {
      game: g,
      outcome: outcomeOf(g),
      inCourse: false,
      bookPlies: 0,
    };
    focus = { kind: 'view', session: c ? new CourseSession(c) : undefined, check };
  }

  /** Analyse from the course root (or the start), with the game's moves up to `ply` preloaded. */
  function analyseFrom(c: GameCheck, session: CourseSession, ply: number) {
    const { ucis, fens } = replayGame(c.game);
    const from = Math.min(c.rootPly ?? 0, ply);
    focus = { kind: 'analyse', session, startFen: fens[from]!, line: ucis.slice(from, ply), side: c.game.myColor };
  }

  function closeFocus() {
    if (focus?.session) {
      void focus.session.flush();
      focus.session.close();
    }
    focus = undefined;
  }

  async function removeGame(g: GameRecord) {
    if (!confirm(`Remove your game against ${opponentOf(g).name} (${dateOf(g.playedAt)})?`)) return;
    try {
      await storage.deleteGame(g.id);
    } catch (e) {
      toasts.error(
        e instanceof TypeError ? 'Your server cannot be reached; try again when you are online.' : String(e),
      );
      return;
    }
    myGames.invalidate();
    toasts.show('Game removed');
  }

  // ---------------------------------------------------------------- dialogs
  let pgnOpen = $state(false);
  let otbOpen = $state(false);
  const eventNames = $derived(events.map((e) => e.event).filter((e) => e !== NO_EVENT));
  /** Expanded OTB events. */
  let openEvents = $state<Record<string, boolean>>({});
</script>

{#snippet resultsTile(title: string, r: Results, testid: string)}
  <div class="tile" data-testid={testid}>
    <span class="tile-title">{title}</span>
    {#if r.games}
      <span class="big">{pct(r)}</span>
      <ResultBar tally={r} labels />
      <span class="muted small">{r.games.toLocaleString()} {r.games === 1 ? 'game' : 'games'} · {wdl(r)}</span>
      {#if averageOpponent(r)}
        <span class="muted small">
          {[`opponents ${averageOpponent(r)}`, performanceRating(r) && `performance ${performanceRating(r)}`]
            .filter(Boolean)
            .join(' · ')}
        </span>
      {/if}
    {:else}
      <span class="muted small">No games</span>
    {/if}
  </div>
{/snippet}

{#snippet openingTable(color: Side, families: FamilyStats[])}
  {@const list = showAllFamilies[color] ? families : families.slice(0, FAMILIES_SHOWN)}
  <div class="op-col" data-testid="openings-{color}">
    <h3>As {color === 'white' ? 'White' : 'Black'}</h3>
    {#if !families.length}
      <p class="muted small">No games with {color === 'white' ? 'White' : 'Black'}.</p>
    {:else}
      <div class="op-table">
        {#each list as f (f.family)}
          {@const key = `${color}|${f.family}`}
          <button
            class="op-row family"
            class:open={expanded[key]}
            onclick={() => (expanded[key] = !expanded[key])}
            aria-expanded={!!expanded[key]}
            data-testid="opening-family"
            data-family={f.family}
          >
            <span class="op-name"><span class="caret" aria-hidden="true">▸</span>{f.family}</span>
            <span class="op-games">{f.games}</span>
            <ResultBar tally={f} />
            <span class="op-score">{pct(f)}</span>
          </button>
          {#if expanded[key]}
            {#each f.variations as v (v.variation)}
              <button
                class="op-row variation"
                onclick={() => showGames(color, f.family, v.variation)}
                title="Show these games"
                data-testid="opening-variation"
                data-variation={v.variation}
              >
                <span class="op-name">{v.variation}</span>
                <span class="op-games">{v.games}</span>
                <ResultBar tally={v} />
                <span class="op-score">{pct(v)}</span>
              </button>
            {/each}
            <button class="op-all small" onclick={() => showGames(color, f.family)}>
              All {f.games}
              {f.family} games ↓
            </button>
          {/if}
        {/each}
      </div>
      {#if families.length > FAMILIES_SHOWN}
        <button class="small link" onclick={() => (showAllFamilies[color] = !showAllFamilies[color])}>
          {showAllFamilies[color] ? 'Show fewer' : `Show all ${families.length} openings`}
        </button>
      {/if}
    {/if}
  </div>
{/snippet}

<header class="g-header">
  <a class="button icon" href={libraryHref()} aria-label="Library">←</a>
  <h1>My games</h1>
  <span class="spacer"></span>
  <a class="button" href={treeHref({ kind: 'me' }, 'white')} data-testid="games-tree">Opening tree</a>
  <button onclick={() => (otbOpen = true)} data-testid="add-otb-game">+ OTB game</button>
  <button onclick={() => (pgnOpen = true)} data-testid="import-pgn-games">Import PGN</button>
  <a class="button" href={settingsHref('accounts')} data-testid="manage-accounts">Accounts</a>
</header>

<main class="games">
  {#if loaded && !accounts.some((a) => !a.scout)}
    <section class="card empty" data-testid="games-empty">
      <h2>Bring in your games</h2>
      <p class="muted">
        Add your Lichess and Chess.com usernames under <a href={settingsHref('accounts')}>Settings → Game accounts</a>
        and Outpost downloads your games. Tournament games go in with <strong>Import PGN</strong>, or enter one by hand
        with
        <strong>+ OTB game</strong>. Then this page shows how you score with each colour and in each opening.
      </p>
    </section>
  {/if}

  <!-- Filters: everything below uses them. -->
  <section class="card filters-card">
    <div class="filters">
      <div class="segmented" role="group" aria-label="Which games">
        {#each [['online', 'Online'], ['otb', 'Over the board'], ['all', 'All']] as const as [id, label] (id)}
          <button
            class:on={prefs.value.gamesSource === id}
            aria-pressed={prefs.value.gamesSource === id}
            onclick={() => setSource(id)}
            data-testid="source-{id}"
          >
            {label}
          </button>
        {/each}
      </div>
      <label class="period small">
        Period
        <select
          value={prefs.value.gamesPeriod}
          onchange={(e) => setPeriod(e.currentTarget.value as GamesPeriod)}
          data-testid="games-period"
        >
          <option value="all">All time</option>
          <option value="3">Last 3 months</option>
          <option value="6">Last 6 months</option>
          <option value="12">Last 12 months</option>
          <option value="24">Last 24 months</option>
          <option value="custom">Since a date…</option>
        </select>
      </label>
      {#if prefs.value.gamesPeriod === 'custom'}
        <input
          type="date"
          value={prefs.value.gamesFrom}
          max={new Date().toISOString().slice(0, 10)}
          onchange={(e) => prefs.set('gamesFrom', e.currentTarget.value)}
          data-testid="games-from"
        />
      {/if}
    </div>
    {#if prefs.value.gamesSource !== 'otb'}
      <div class="filters">
        {#each SPEEDS as s (s)}
          <button class="chip" class:on={prefs.value.gamesSpeeds.includes(s)} onclick={() => toggleSpeed(s)}>
            {s}
          </button>
        {/each}
        <label class="small">
          <input
            type="checkbox"
            checked={prefs.value.gamesRatedOnly}
            onchange={(e) => prefs.set('gamesRatedOnly', e.currentTarget.checked)}
          /> rated only
        </label>
        {#if prefs.value.gamesSource === 'all' && hasOtb}
          <span class="muted small">Speeds and “rated” apply to online games.</span>
        {/if}
      </div>
    {/if}
  </section>

  <section class="card" data-testid="overview">
    <h2>How you score{period ? `, ${period}` : ''}</h2>
    <div class="tiles three">
      {@render resultsTile('As White', summary.white, 'score-white')}
      {@render resultsTile('As Black', summary.black, 'score-black')}
      {@render resultsTile('All games', summary.all, 'score-all')}
    </div>
  </section>

  <section class="card" data-testid="openings">
    <div class="head">
      <h2>Your openings</h2>
      <span class="muted small">
        After 1.d4 and quiet first moves, games are named by Black's setup (King's Indian, Grünfeld, QGD, …) whatever
        White's move order; the variation is the book name or White's system.
      </span>
    </div>
    {#if !openings}
      <p class="muted">{loaded && !games.length ? 'No games for these filters.' : 'Naming your openings…'}</p>
    {:else}
      <div class="op-cols">
        {@render openingTable('white', openings.white)}
        {@render openingTable('black', openings.black)}
      </div>
    {/if}
  </section>

  <section class="card">
    <div class="head">
      <h2>Your games against your repertoire</h2>
      {#if courses.length}
        <select bind:value={courseId} data-testid="report-course">
          {#each courses as c (c.id)}
            <option value={c.id}>{c.title} ({c.side === 'white' ? 'White' : 'Black'})</option>
          {/each}
        </select>
      {/if}
    </div>

    {#if !courses.length}
      <p class="muted">Create or import a course first.</p>
    {:else if computing && !report}
      <p class="muted">Comparing your games…</p>
    {:else if report && course}
      <div class="tiles" data-testid="report-summary">
        <div class="tile">
          <span class="big">{report.total.games}</span>
          <span class="muted">
            {report.total.games === 1 ? 'game' : 'games'} in this repertoire (as {course.side}){period
              ? `, ${period}`
              : ''}
          </span>
        </div>
        <div class="tile">
          <span class="big">{pct(report.total)}</span>
          <span class="muted">your score · {wdl(report.total)}</span>
        </div>
        <div class="tile">
          <span class="big">{counts.me}</span><span class="muted">times you left the book</span>
        </div>
        <div class="tile">
          <span class="big">{counts.opp}</span><span class="muted">times your opponent did</span>
        </div>
        <div class="tile">
          <span class="big">{counts.end}</span><span class="muted">reached the end of the book</span>
        </div>
        <div class="tile">
          <span class="big">{(counts.avgDepth / 2).toFixed(1)}</span><span class="muted">moves in book on average</span>
        </div>
      </div>

      {#if report.total.games === 0}
        <p class="muted">No games reach this course yet. Add an account in Settings, or check the filters.</p>
      {:else}
        <h3>Where you deviated</h3>
        {#if groups.some((g) => g.by === 'me')}
          <div class="scroll">
            <table class="t" data-testid="deviations-me">
              <thead>
                <tr><th>Position</th><th>You played</th><th>Repertoire</th><th>Games</th><th>Score</th><th></th></tr>
              </thead>
              <tbody>
                {#each groups.filter((g) => g.by === 'me').slice(0, 15) as g (g.fromKey + g.uci)}
                  <tr>
                    <td class="line">{lineTo(g.fromKey)}</td>
                    <td><strong>{formatSanLine([g.san], g.ply)}</strong></td>
                    <td>{g.expected.join(', ')}</td>
                    <td>{g.games}</td>
                    <td>{pct(g)} <span class="muted small">{wdl(g)}</span></td>
                    <td><a href={openGroup(g)}>Open</a></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {:else}
          <p class="muted">You always followed your repertoire. 👍</p>
        {/if}

        <h3>Where opponents left your repertoire</h3>
        {#if groups.some((g) => g.by === 'opponent')}
          <div class="scroll">
            <table class="t" data-testid="deviations-opponent">
              <thead>
                <tr>
                  <th>Position</th><th>They played</th><th>Prepared</th><th>Games</th><th>Your score</th><th></th>
                </tr>
              </thead>
              <tbody>
                {#each groups.filter((g) => g.by === 'opponent').slice(0, 15) as g (g.fromKey + g.uci)}
                  <tr>
                    <td class="line">{lineTo(g.fromKey)}</td>
                    <td><strong>{formatSanLine([g.san], g.ply)}</strong></td>
                    <td>{g.expected.join(', ')}</td>
                    <td>{g.games}</td>
                    <td>{pct(g)} <span class="muted small">{wdl(g)}</span></td>
                    <td><a href={openGroup(g)}>Open</a></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {:else}
          <p class="muted">Your opponents never left your repertoire.</p>
        {/if}
      {/if}
    {/if}
  </section>

  {#if prefs.value.gamesSource !== 'online'}
    <section class="card" data-testid="otb">
      <div class="head">
        <h2>Over the board</h2>
        <span class="spacer"></span>
        <button class="small" onclick={() => (otbOpen = true)}>+ OTB game</button>
        <button class="small" onclick={() => (pgnOpen = true)}>Import PGN</button>
      </div>
      {#if !events.length}
        <p class="muted">
          No over-the-board games yet. Import a tournament's PGN (tick “over-the-board games”), or add a game by playing
          its moves.
        </p>
      {:else}
        <div class="events">
          {#each events as e (e.event)}
            <div class="event" data-testid="otb-event" data-event={e.event}>
              <button
                class="event-head"
                onclick={() => (openEvents[e.event] = !openEvents[e.event])}
                aria-expanded={!!openEvents[e.event]}
              >
                <span class="event-name"><span class="caret" aria-hidden="true">▸</span>{e.event}</span>
                <span class="muted small">
                  {dateOf(e.from)}{e.to.slice(0, 10) !== e.from.slice(0, 10) ? ` – ${dateOf(e.to)}` : ''}
                </span>
                <span class="event-score" data-testid="otb-score">{points(e)} / {e.games}</span>
                <ResultBar tally={e} />
                <span class="muted small">
                  {#if performanceRating(e)}performance {performanceRating(e)}{:else if averageOpponent(e)}opponents
                    {averageOpponent(e)}{/if}
                </span>
              </button>
              {#if openEvents[e.event]}
                <div class="scroll">
                  <table class="t">
                    <tbody>
                      {#each e.records as g (g.id)}
                        <tr data-testid="otb-game">
                          <td class="muted">{g.round ? `R${g.round}` : dateOf(g.playedAt)}</td>
                          <td><span class="side {g.myColor}" title="You played {g.myColor}"></span></td>
                          <td>{opponentLabel(g)}</td>
                          <td class="res {outcomeOf(g)}">{outcomeOf(g)}</td>
                          <td class="opening">{openingLabel(g)}</td>
                          <td class="acts">
                            <button class="small" onclick={() => view(g)} data-testid="view-game">View</button>
                            <button
                              class="small danger"
                              onclick={() => removeGame(g)}
                              aria-label="Remove game"
                              data-testid="remove-game"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}

  <section class="card" id="games-list" data-testid="games-list">
    <div class="head">
      <h2>Games <span class="muted small">({listed.length.toLocaleString()})</span></h2>
      {#if openingFilter}
        <button class="chip on" onclick={() => (openingFilter = undefined)} data-testid="opening-filter">
          As {openingFilter.color}: {openingFilter.family}{openingFilter.variation
            ? `: ${openingFilter.variation}`
            : ''} ✕
        </button>
      {/if}
    </div>
    {#if listed.length}
      <div class="scroll">
        <table class="t" data-testid="games-table">
          <thead>
            <tr>
              <th>Date</th><th></th><th>Opponent</th><th>Result</th><th>Opening</th><th>Where</th>
              {#if course}<th>Left the book</th>{/if}<th></th>
            </tr>
          </thead>
          <tbody>
            {#each listed.slice(0, shown) as g (g.id)}
              {@const c = checkById.get(g.id)}
              <tr data-testid="game-row">
                <td>{dateOf(g.playedAt)}</td>
                <td><span class="side {g.myColor}" title="You played {g.myColor}"></span></td>
                <td>{opponentLabel(g)}</td>
                <td class="res {outcomeOf(g)}">{outcomeOf(g)}</td>
                <td class="opening">{openingLabel(g)}</td>
                <td class="muted small">{kindOf(g)}</td>
                {#if course}
                  <td>
                    {#if c?.left}
                      {formatSanLine([c.left.san], c.left.ply)}
                      <span class="who {c.left.by}">{c.left.by === 'me' ? 'you' : 'opponent'}</span>
                    {:else if c?.endOfBook}
                      <span class="muted">end of book</span>
                    {:else if c?.inCourse}
                      <span class="muted">stayed in book</span>
                    {/if}
                  </td>
                {/if}
                <td class="acts">
                  {#if c?.inCourse}<a href={openPosition(c)}>Position</a>{/if}
                  <button class="small" onclick={() => view(g)} data-testid="view-game">View</button>
                  {#if g.url}<a href={g.url} target="_blank" rel="noopener" aria-label="Open on the site">↗</a>{/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if listed.length > shown}
        <button onclick={() => (shown += 100)}>Show more ({(listed.length - shown).toLocaleString()} left)</button>
      {/if}
    {:else if loaded}
      <p class="muted">No games for these filters.</p>
    {/if}
  </section>
</main>

{#if focus}
  <FocusView title={focus.kind === 'view' ? 'Game' : 'Analyse game'} onclose={closeFocus} testid="focus-view">
    {#key focus}
      {#if focus.kind === 'view'}
        {@const f = focus}
        {@const s = f.session}
        <GameViewer check={f.check} session={s} onanalyse={s ? (ply) => analyseFrom(f.check, s, ply) : undefined} />
      {:else}
        <AnalyseMode session={focus.session} startFen={focus.startFen} line={focus.line} orientation={focus.side} />
      {/if}
    {/key}
  </FocusView>
{/if}

<PgnGamesDialog bind:open={pgnOpen} />
<OtbGameDialog bind:open={otbOpen} events={eventNames} />

<style>
  .g-header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 72rem;
    margin: 0 auto;
    padding: max(1rem, env(safe-area-inset-top)) 1rem 0.5rem;
    flex-wrap: wrap;
  }
  h1 {
    margin: 0 0.5rem 0 0;
    font-size: 1.6rem;
  }
  .spacer {
    flex: 1;
  }
  .games {
    max-width: 72rem;
    margin: 0.5rem auto 4rem;
    padding: 0 1rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  .empty {
    border-style: dashed;
  }
  h2 {
    margin: 0;
    font-size: 1.15rem;
  }
  h3 {
    margin: 0.5rem 0 0;
    font-size: 0.95rem;
  }
  .head {
    display: flex;
    gap: 0.5rem 0.8rem;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .muted {
    color: var(--muted);
    margin: 0;
  }
  .small {
    font-size: 0.85rem;
  }
  .filters-card {
    gap: 0.5rem;
  }
  .filters {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
    align-items: center;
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
    min-height: 32px;
    padding: 0 0.9rem;
    font-size: 0.88rem;
    color: var(--muted);
  }
  .segmented button.on {
    background: var(--accent);
    color: var(--on-accent);
  }
  .period {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-left: 0.4rem;
  }
  .period select,
  input[type='date'] {
    min-height: 36px;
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
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 0.5rem;
  }
  .tiles.three {
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 0.75rem;
  }
  .tile {
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.6rem 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .tile-title {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .big {
    font-size: 1.5rem;
    font-weight: 650;
  }

  /* ---- openings ---- */
  .op-cols {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
    gap: 1.25rem;
  }
  .op-col {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
  }
  .op-col h3 {
    margin: 0;
  }
  .op-table {
    display: flex;
    flex-direction: column;
  }
  .op-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 3rem minmax(4rem, 7rem) 3rem;
    gap: 0.6rem;
    align-items: center;
    text-align: left;
    background: none;
    border: 0;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
    border-radius: 0;
    padding: 0.45rem 0.3rem;
    min-height: 40px;
    font: inherit;
    color: var(--fg);
    cursor: pointer;
  }
  .op-row:hover {
    background: var(--bg);
  }
  .op-row.variation {
    padding-left: 1.6rem;
    font-size: 0.88rem;
    color: var(--muted);
  }
  .op-row.variation:hover {
    color: var(--fg);
  }
  .op-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .family .op-name {
    font-weight: 600;
  }
  .caret {
    display: inline-block;
    width: 1.1rem;
    color: var(--muted);
    transition: transform 0.15s;
  }
  .open .caret,
  [aria-expanded='true'] .caret {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .caret {
      transition: none;
    }
  }
  .op-games,
  .op-score {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .op-games {
    color: var(--muted);
  }
  .op-all {
    align-self: flex-start;
    margin: 0.3rem 0 0.4rem 1.6rem;
    background: none;
    border: 0;
    color: var(--link);
    padding: 0;
    min-height: 32px;
  }
  .link {
    align-self: flex-start;
    background: none;
    border: 0;
    color: var(--link);
    padding: 0;
  }

  /* ---- events ---- */
  .events {
    display: flex;
    flex-direction: column;
  }
  .event {
    border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }
  .event-head {
    width: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 4.5rem minmax(4rem, 7rem) 9rem;
    gap: 0.75rem;
    align-items: center;
    background: none;
    border: 0;
    border-radius: 0;
    text-align: left;
    padding: 0.55rem 0.3rem;
    font: inherit;
    color: var(--fg);
    cursor: pointer;
  }
  .event-head:hover {
    background: var(--bg);
  }
  @media (max-width: 700px) {
    .event-head {
      grid-template-columns: minmax(0, 1fr) 4rem 5rem;
    }
    .event-head > :nth-child(2),
    .event-head > :nth-child(5) {
      display: none;
    }
  }
  .event-name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .event-score {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  /* ---- tables ---- */
  .scroll {
    overflow-x: auto;
  }
  .t {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.88rem;
  }
  .t th {
    text-align: left;
    color: var(--muted);
    font-weight: 500;
    border-bottom: 1px solid var(--border);
    padding: 0.3rem 0.4rem;
  }
  .t td {
    padding: 0.35rem 0.4rem;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
    vertical-align: middle;
  }
  .line {
    max-width: 26rem;
  }
  .opening {
    max-width: 18rem;
  }
  .side {
    display: inline-block;
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    vertical-align: middle;
  }
  .side.white {
    background: var(--wdl-white);
  }
  .side.black {
    background: var(--wdl-black);
  }
  .res.win {
    color: var(--res-win);
  }
  .res.loss {
    color: var(--danger);
  }
  .who {
    font-size: 0.75rem;
    padding: 0.05rem 0.4rem;
    border-radius: 4px;
    margin-left: 0.3rem;
    border: 1px solid var(--border);
  }
  .who.me {
    border-color: var(--warn);
    color: var(--warn);
  }
  .acts {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    white-space: nowrap;
  }
</style>
