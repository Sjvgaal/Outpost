<script lang="ts">
  import FocusView from '../components/FocusView.svelte';
  import AnalyseMode from '../components/AnalyseMode.svelte';
  import GameViewer from '../components/GameViewer.svelte';
  import Dialog from '../components/Dialog.svelte';
  import { pickFile } from '../lib/files';
  import { storage, sync, type CourseSummary } from '../storage';
  import { newId, pathTo, reachableKeys, rootLine } from '../core/course';
  import {
    analyseGames,
    filterGames,
    gamesFromPgn,
    pgnPlayers,
    groupDepartures,
    periodLabel,
    replayGame,
    scorePct,
    SPEEDS,
    type CourseGames,
    type DepartureGroup,
    type GameAccount,
    type GameCheck,
    type GamesPeriod,
    type Site,
    type Speed,
    type Tally,
  } from '../core/games';
  import { formatSanLine, plyOf } from '../core/moves';
  import type { Course } from '../core/types';
  import { gameSync } from '../games/sync.svelte';
  import { myGames } from '../games/my-games.svelte';
  import { startLichessLogin } from '../games/lichess-auth';
  import { CourseSession } from '../lib/course-session.svelte';
  import { courseHref, libraryHref } from '../lib/router.svelte';
  import { prefs } from '../lib/prefs.svelte';
  import { toasts } from '../lib/toast.svelte';

  // ---------------------------------------------------------------- accounts
  let accounts = $state<GameAccount[]>([]);
  let site = $state<Site>('lichess');
  let username = $state('');
  /** Optional: only download games from this date (YYYY-MM-DD). */
  let since = $state('');

  async function loadAccounts() {
    accounts = await storage.listAccounts();
  }
  void loadAccounts();
  // With a server: its download progress and any games it fetched meanwhile.
  void gameSync.refresh();

  const loggedIn = (a: GameAccount) => !!a.token || !!a.lichessLogin;
  const failed = (e: unknown) =>
    toasts.error(
      e instanceof TypeError ? 'Your server cannot be reached; try again when you are online.' : (e as Error).message,
    );

  // Refresh the cards when a sync finishes.
  $effect(() => {
    void myGames.version;
    void loadAccounts();
  });

  async function addAccount() {
    // Take the input right away, so typing the next name meanwhile is not wiped.
    const name = username.trim();
    const which = site;
    if (!name) return;
    username = '';
    if (accounts.some((a) => a.site === which && a.username.toLowerCase() === name.toLowerCase())) {
      toasts.error('That account is already added.');
      return;
    }
    const acc: GameAccount = {
      id: newId(),
      site: which,
      username: name,
      addedAt: new Date().toISOString(),
      gameCount: 0,
    };
    if (since) acc.since = new Date(`${since}T00:00:00`).getTime();
    since = '';
    try {
      await storage.putAccount(acc);
    } catch (e) {
      failed(e);
      return;
    }
    await loadAccounts();
    void gameSync.sync(acc).catch(failed);
  }

  async function removeAccount(a: GameAccount) {
    if (
      !confirm(
        `Remove ${a.username} (${siteName(a.site)}) and its ${a.gameCount} games ${sync.serverMode ? 'from your account' : 'from this device'}?`,
      )
    )
      return;
    gameSync.cancel(a.id);
    try {
      await storage.deleteAccount(a.id);
    } catch (e) {
      failed(e);
      return;
    }
    myGames.invalidate();
    await loadAccounts();
  }

  const siteName = (s: Site) => (s === 'lichess' ? 'Lichess' : s === 'chesscom' ? 'Chess.com' : 'PGN');
  const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : 'never');

  /** "1,234 games · last sync … · since …" */
  function accountStatus(a: GameAccount): string {
    const parts = [`${a.gameCount.toLocaleString()} ${a.gameCount === 1 ? 'game' : 'games'}`];
    if (a.site !== 'pgn') parts.push(`last sync ${when(a.lastSyncAt)}`);
    if (a.since) parts.push(`since ${new Date(a.since).toLocaleDateString()}`);
    return parts.join(' · ');
  }

  // ---------------------------------------------------------------- report
  let courses = $state<CourseSummary[]>([]);
  let courseId = $state<string | undefined>();
  let course = $state.raw<Course | undefined>();
  let report = $state.raw<CourseGames | undefined>();
  let groups = $state.raw<DepartureGroup[]>([]);
  let computing = $state(false);
  let shown = $state(50);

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
    const filter = {
      speeds: prefs.value.gamesSpeeds,
      ratedOnly: prefs.value.gamesRatedOnly,
      period: prefs.value.gamesPeriod,
      from: prefs.value.gamesFrom,
    };
    void myGames.version;
    if (!c) return;
    let cancelled = false;
    computing = true;
    void myGames.games(c.side).then((all) => {
      if (cancelled) return;
      const r = analyseGames(c, filterGames(all, filter), reachableKeys(c));
      report = r;
      groups = groupDepartures(r.checks);
      shown = 50;
      computing = false;
    });
    return () => {
      cancelled = true;
    };
  });

  const inCourse = $derived(
    (report?.checks ?? []).filter((c) => c.inCourse).sort((a, b) => b.game.playedAt.localeCompare(a.game.playedAt)),
  );
  const counts = $derived({
    me: inCourse.filter((c) => c.left?.by === 'me').length,
    opp: inCourse.filter((c) => c.left?.by === 'opponent').length,
    end: inCourse.filter((c) => c.endOfBook).length,
    avgDepth: inCourse.length ? inCourse.reduce((s, c) => s + c.bookPlies, 0) / inCourse.length : 0,
  });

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

  /** The stored line to a book position, with numbers. */
  function lineTo(key: string): string {
    if (!course) return '';
    const root = rootLine(course).moves.map((m) => m.san);
    const path = pathTo(course, key)?.map((e) => e.san) ?? [];
    return formatSanLine([...root, ...path], plyOf(rootLine(course).pos) - root.length) || 'start';
  }

  const pct = (t: Tally) => `${scorePct(t)}%`;
  const wdl = (t: Tally) => `+${t.win} =${t.draw} −${t.loss}`;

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

  // ---------------------------------------------------------------- view / analyse a game
  let focus = $state<
    | { kind: 'view'; session: CourseSession; check: GameCheck }
    | { kind: 'analyse'; session: CourseSession; startFen: string; line: string[]; side: 'white' | 'black' }
    | undefined
  >();

  function view(c: GameCheck) {
    if (!course) return;
    focus = { kind: 'view', session: new CourseSession(course), check: c };
  }

  /** Analyse from the course root (or the start), with the game's moves up to `ply` preloaded. */
  function analyseFrom(c: GameCheck, session: CourseSession, ply: number) {
    const { ucis, fens } = replayGame(c.game);
    const from = Math.min(c.rootPly ?? 0, ply);
    focus = { kind: 'analyse', session, startFen: fens[from]!, line: ucis.slice(from, ply), side: c.game.myColor };
  }

  // ---------------------------------------------------------------- PGN import
  let pgnOpen = $state(false);
  let pgnText = $state('');
  let pgnMe = $state('');
  const pgnNames = $derived(pgnText.trim() ? pgnPlayers(pgnText) : []);
  $effect(() => {
    if (pgnNames.length && !pgnNames.some((p) => p.name === pgnMe)) pgnMe = pgnNames[0]!.name;
  });

  function openPgnImport() {
    pgnText = '';
    pgnMe = '';
    pgnOpen = true;
  }

  async function loadPgnFile() {
    const file = await pickFile('.pgn,application/vnd.chess-pgn,text/plain');
    if (file) pgnText = await file.text();
  }

  async function importPgnGames() {
    if (!pgnMe) return;
    let acc = accounts.find((a) => a.site === 'pgn' && a.username.toLowerCase() === pgnMe.toLowerCase());
    acc ??= { id: newId(), site: 'pgn', username: pgnMe, addedAt: new Date().toISOString(), gameCount: 0 };
    const games = gamesFromPgn(pgnText, acc);
    try {
      await storage.putAccount(acc); // with a server, the account must exist before its games
      await storage.putGames(games);
      await storage.putAccount({
        ...acc,
        gameCount: await storage.countGames(acc.id),
        lastSyncAt: new Date().toISOString(),
      });
    } catch (e) {
      failed(e);
      return;
    }
    pgnOpen = false;
    myGames.invalidate();
    toasts.show(`Imported ${games.length} game${games.length === 1 ? '' : 's'} played by ${pgnMe}`);
  }

  function closeFocus() {
    if (focus) {
      void focus.session.flush();
      focus.session.close();
    }
    focus = undefined;
  }

  function opponent(c: GameCheck) {
    const p = c.game.myColor === 'white' ? c.game.black : c.game.white;
    return `${p.name}${p.rating ? ` (${p.rating})` : ''}`;
  }
</script>

<header class="g-header">
  <a class="button icon" href={libraryHref()} aria-label="Library">←</a>
  <h1>My games</h1>
</header>

<main class="games">
  <section class="card">
    <h2>Accounts</h2>
    <p class="muted" data-testid="accounts-intro">
      {#if sync.serverMode}
        Your server downloads your games and keeps them up to date (new games every few hours), so every device you log
        in on has them without downloading again. Add as many Lichess and Chess.com accounts as you like. Logging in to
        Lichess downloads three times faster (60 instead of 20 games per second); Chess.com needs no login.
      {:else}
        Games are downloaded to this device. Add as many Lichess and Chess.com accounts as you like. Logging in to
        Lichess downloads your games three times faster (60 instead of 20 per second); Chess.com needs no login.
      {/if}
    </p>
    <div class="accounts" data-testid="accounts">
      {#each accounts as a (a.id)}
        {@const p = gameSync.progress[a.id]}
        <article class="account" data-testid="account" data-site={a.site} data-username={a.username}>
          <div class="acc-head">
            <span class="site {a.site}">{siteName(a.site)}</span>
            <strong>{a.username}</strong>
            {#if a.site === 'lichess'}
              <span class="muted small">{loggedIn(a) ? '· logged in' : '· not logged in'}</span>
            {/if}
          </div>
          <div class="muted small" data-testid="account-status">
            {#if p?.running}
              {p.message} {p.fetched.toLocaleString()} new {p.fetched === 1 ? 'game' : 'games'}
            {:else}
              {accountStatus(a)}
              {#if p?.error}<span class="error"> · {p.error}</span>{/if}
            {/if}
          </div>
          <div class="acc-actions">
            {#if a.site === 'pgn'}
              <!-- imported from PGN: nothing to sync -->
            {:else if p?.running}
              <button class="small" onclick={() => gameSync.cancel(a.id)}>Stop</button>
            {:else}
              <button class="small primary" onclick={() => gameSync.sync(a).catch(failed)} data-testid="sync">
                Sync
              </button>
            {/if}
            {#if a.site === 'lichess' && !loggedIn(a)}
              <button class="small" onclick={() => startLichessLogin(a.username)} data-testid="lichess-login">
                Log in (3× faster)
              </button>
            {/if}
            <button class="small danger" onclick={() => removeAccount(a)}>Remove</button>
          </div>
        </article>
      {/each}
    </div>
    <form class="add" onsubmit={(e) => (e.preventDefault(), addAccount())}>
      <select bind:value={site} data-testid="add-site">
        <option value="lichess">Lichess</option>
        <option value="chesscom">Chess.com</option>
      </select>
      <input
        bind:value={username}
        placeholder="Username"
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
        data-testid="add-username"
      />
      <label class="since small">
        Only games since
        <input type="date" bind:value={since} max={new Date().toISOString().slice(0, 10)} data-testid="add-since" />
      </label>
      <button class="primary" type="submit" disabled={!username.trim()} data-testid="add-account">Add account</button>
    </form>
    <div class="pgn-import">
      <button onclick={openPgnImport} data-testid="import-pgn-games">Import games from PGN…</button>
      <span class="muted small">Over-the-board games or other sites: paste or upload a PGN.</span>
    </div>
  </section>

  <section class="card">
    <div class="report-head">
      <h2>Your games against your repertoire</h2>
      <select bind:value={courseId} data-testid="report-course">
        {#each courses as c (c.id)}
          <option value={c.id}>{c.title} ({c.side === 'white' ? 'White' : 'Black'})</option>
        {/each}
      </select>
    </div>
    <div class="filters">
      {#each SPEEDS as s (s)}
        <button class="chip" class:on={prefs.value.gamesSpeeds.includes(s)} onclick={() => toggleSpeed(s)}>{s}</button>
      {/each}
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
      <label class="small">
        <input
          type="checkbox"
          checked={prefs.value.gamesRatedOnly}
          onchange={(e) => prefs.set('gamesRatedOnly', e.currentTarget.checked)}
        /> rated only
      </label>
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
            {report.total.games === 1 ? 'game' : 'games'} in this repertoire (as {course.side}){periodLabel(
              prefs.value.gamesPeriod,
              prefs.value.gamesFrom,
            )
              ? `, ${periodLabel(prefs.value.gamesPeriod, prefs.value.gamesFrom)}`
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
        <p class="muted">No games reach this course yet. Add an account above, or check the speed filters.</p>
      {:else}
        <h3>Where you deviated</h3>
        {#if groups.some((g) => g.by === 'me')}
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
        {:else}
          <p class="muted">You always followed your repertoire. 👍</p>
        {/if}

        <h3>Where opponents left your repertoire</h3>
        {#if groups.some((g) => g.by === 'opponent')}
          <table class="t" data-testid="deviations-opponent">
            <thead>
              <tr><th>Position</th><th>They played</th><th>Prepared</th><th>Games</th><th>Your score</th><th></th></tr>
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
        {:else}
          <p class="muted">Your opponents never left your repertoire.</p>
        {/if}

        <h3>Games</h3>
        <table class="t" data-testid="games-table">
          <thead>
            <tr><th>Date</th><th>Opponent</th><th>Speed</th><th>Result</th><th>Left the book</th><th></th></tr>
          </thead>
          <tbody>
            {#each inCourse.slice(0, shown) as c (c.game.id)}
              <tr data-testid="game-row">
                <td>{new Date(c.game.playedAt).toLocaleDateString()}</td>
                <td>{opponent(c)}</td>
                <td>{c.game.speed}</td>
                <td class="res {c.outcome}">{c.outcome}</td>
                <td>
                  {#if c.left}
                    {formatSanLine([c.left.san], c.left.ply)}
                    <span class="who {c.left.by}">{c.left.by === 'me' ? 'you' : 'opponent'}</span>
                  {:else if c.endOfBook}
                    <span class="muted">end of book after {Math.ceil(c.endOfBook.ply / 2)} moves</span>
                  {:else}
                    <span class="muted">stayed in book</span>
                  {/if}
                </td>
                <td class="acts">
                  <a href={openPosition(c)}>Position</a>
                  <button class="small" onclick={() => view(c)} data-testid="view-game">View</button>
                  <a href={c.game.url} target="_blank" rel="noopener">↗</a>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if inCourse.length > shown}
          <button onclick={() => (shown += 100)}>Show more ({inCourse.length - shown} left)</button>
        {/if}
      {/if}
    {/if}
  </section>
</main>

{#if focus}
  <FocusView title={focus.kind === 'view' ? 'Game' : 'Analyse game'} onclose={closeFocus} testid="focus-view">
    {#key focus}
      {#if focus.kind === 'view'}
        {@const f = focus}
        <GameViewer check={f.check} session={f.session} onanalyse={(ply) => analyseFrom(f.check, f.session, ply)} />
      {:else}
        <AnalyseMode session={focus.session} startFen={focus.startFen} line={focus.line} orientation={focus.side} />
      {/if}
    {/key}
  </FocusView>
{/if}

<Dialog open={pgnOpen} onclose={() => (pgnOpen = false)} title="Import games from PGN" testid="pgn-games-dialog">
  <label class="field">
    <span>Paste PGN, or <button class="small" onclick={loadPgnFile}>choose a file…</button></span>
    <textarea bind:value={pgnText} rows="8" placeholder="[Event ...]" data-testid="pgn-games-text"></textarea>
  </label>
  {#if pgnNames.length}
    <label class="field">
      <span>Which player are you?</span>
      <select bind:value={pgnMe} data-testid="pgn-games-me">
        {#each pgnNames as p (p.name)}
          <option value={p.name}>{p.name} ({p.games} {p.games === 1 ? 'game' : 'games'})</option>
        {/each}
      </select>
    </label>
  {/if}
  {#snippet actions()}
    <button onclick={() => (pgnOpen = false)}>Cancel</button>
    <button class="primary" onclick={importPgnGames} disabled={!pgnMe} data-testid="pgn-games-import">Import</button>
  {/snippet}
</Dialog>

<style>
  .g-header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    max-width: 72rem;
    margin: 0 auto;
    padding: max(1rem, env(safe-area-inset-top)) 1rem 0.5rem;
  }
  h1 {
    margin: 0;
    font-size: 1.6rem;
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
  }
  h2 {
    margin: 0;
    font-size: 1.15rem;
  }
  h3 {
    margin: 0.5rem 0 0;
    font-size: 0.95rem;
  }
  .muted {
    color: var(--muted);
    margin: 0;
  }
  .small {
    font-size: 0.85rem;
  }
  .error {
    color: var(--danger);
  }
  .accounts {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    gap: 0.75rem;
  }
  .account {
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.7rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .acc-head {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .site {
    font-size: 0.75rem;
    padding: 0.1rem 0.5rem;
    border-radius: 4px;
    color: #fff;
  }
  .site.lichess {
    background: #3b3b3b;
  }
  .site.chesscom {
    background: #5d9948;
  }
  .acc-actions,
  .add,
  .filters,
  .report-head {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
    align-items: center;
  }
  .report-head {
    justify-content: space-between;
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
  .since {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .pgn-import {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    flex-wrap: wrap;
  }
  textarea {
    width: 100%;
    font: inherit;
    font-size: 0.85rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 0.5rem;
    background: var(--bg);
    color: var(--fg);
  }
  .site.pgn {
    background: #2b6cb0;
  }
  .add input {
    flex: 1;
    min-width: 10rem;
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
    color: #fff;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 0.5rem;
  }
  .tile {
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.6rem 0.75rem;
    display: flex;
    flex-direction: column;
  }
  .big {
    font-size: 1.5rem;
    font-weight: 650;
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
    border-color: #b7791f;
    color: #b7791f;
  }
  .acts {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    white-space: nowrap;
  }
</style>
