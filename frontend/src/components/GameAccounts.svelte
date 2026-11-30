<script lang="ts">
  /** Your Lichess, Chess.com and PGN (over-the-board) accounts: Settings → Game accounts. */
  import PgnGamesDialog from './PgnGamesDialog.svelte';
  import { storage, sync } from '../storage';
  import { newId } from '../core/course';
  import type { GameAccount, Site } from '../core/games';
  import { gameSync } from '../games/sync.svelte';
  import { myGames } from '../games/my-games.svelte';
  import { startLichessLogin } from '../games/lichess-auth';
  import { toasts } from '../lib/toast.svelte';
  import { treeHref } from '../lib/router.svelte';

  let accounts = $state.raw<GameAccount[]>([]);
  let site = $state<Exclude<Site, 'pgn'>>('lichess');
  let username = $state('');
  /** Optional: only download games from this date (YYYY-MM-DD). */
  let since = $state('');
  let pgnOpen = $state(false);

  async function loadAccounts() {
    accounts = await storage.listAccounts();
  }
  // With a server: its download progress and any games it fetched meanwhile.
  void gameSync.refresh();
  // Refresh the cards when a sync or an import finishes.
  $effect(() => {
    void myGames.version;
    void loadAccounts();
  });

  const online = $derived(accounts.filter((a) => a.site !== 'pgn' && !a.scout));
  const scouts = $derived(accounts.filter((a) => a.scout));
  const pgn = $derived(accounts.filter((a) => a.site === 'pgn'));

  const loggedIn = (a: GameAccount) => !!a.token || !!a.lichessLogin;
  const failed = (e: unknown) =>
    toasts.error(
      e instanceof TypeError ? 'Your server cannot be reached; try again when you are online.' : (e as Error).message,
    );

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

  async function setOtb(a: GameAccount, otb: boolean) {
    try {
      await storage.putAccount({ ...a, otb });
    } catch (e) {
      failed(e);
      return;
    }
    myGames.invalidate();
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
</script>

{#snippet onlineCard(a: GameAccount)}
  {@const p = gameSync.progress[a.id]}
  <article class="account" data-testid="account" data-site={a.site} data-username={a.username}>
    <div class="acc-head">
      <span class="site {a.site}">{siteName(a.site)}</span>
      <strong>{a.username}</strong>
      {#if a.site === 'lichess' && !a.scout}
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
      {#if p?.running}
        <button class="small" onclick={() => gameSync.cancel(a.id)}>Stop</button>
      {:else}
        <button class="small primary" onclick={() => gameSync.sync(a).catch(failed)} data-testid="sync"> Sync </button>
      {/if}
      {#if a.site === 'lichess' && !a.scout && !loggedIn(a)}
        <button class="small" onclick={() => startLichessLogin(a.username)} data-testid="lichess-login">
          Log in (3× faster)
        </button>
      {/if}
      <button class="small danger" onclick={() => removeAccount(a)}>Remove</button>
    </div>
  </article>
{/snippet}

<div class="game-accounts">
  <p class="muted" data-testid="accounts-intro">
    {#if sync.serverMode}
      Your server downloads your games and keeps them up to date (new games every few hours), so every device you log in
      on has them without downloading again. Add as many Lichess and Chess.com accounts as you like. Logging in to
      Lichess downloads three times faster (60 instead of 20 games per second); Chess.com needs no login.
    {:else}
      Games are downloaded to this device. Add as many Lichess and Chess.com accounts as you like. Logging in to Lichess
      downloads your games three times faster (60 instead of 20 per second); Chess.com needs no login.
    {/if}
  </p>

  <div class="accounts" data-testid="accounts">
    {#each online as a (a.id)}
      {@render onlineCard(a)}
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

  <h3>Imported games (PGN)</h3>
  {#if pgn.length}
    <div class="accounts">
      {#each pgn as a (a.id)}
        <article class="account" data-testid="account" data-site="pgn" data-username={a.username}>
          <div class="acc-head">
            <span class="site pgn">{a.otb ? 'OTB' : 'PGN'}</span>
            <strong>{a.username}</strong>
          </div>
          <div class="muted small" data-testid="account-status">{accountStatus(a)}</div>
          <label class="small otb-toggle">
            <input
              type="checkbox"
              checked={!!a.otb}
              onchange={(e) => setOtb(a, e.currentTarget.checked)}
              data-testid="account-otb"
            />
            Over-the-board games
          </label>
          <div class="acc-actions">
            <button class="small danger" onclick={() => removeAccount(a)}>Remove</button>
          </div>
        </article>
      {/each}
    </div>
  {/if}
  <div class="pgn-import">
    <button onclick={() => (pgnOpen = true)} data-testid="import-pgn-games">Import games from PGN…</button>
    <span class="muted small">
      Tournament games or games from other sites. Games you enter by hand (My games → Add OTB game) are listed here too.
    </span>
  </div>

  <h3>Scouted players</h3>
  <p class="muted small">
    Other players' accounts, downloaded for the <a href={treeHref()}>opening tree</a>. Their games never count as yours.
    Add one from the opening tree (“Look up a player”).
  </p>
  {#if scouts.length}
    <div class="accounts" data-testid="scouts">
      {#each scouts as a (a.id)}
        {@render onlineCard(a)}
      {/each}
    </div>
  {/if}
</div>

<PgnGamesDialog bind:open={pgnOpen} />

<style>
  .game-accounts {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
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
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 0.75rem;
  }
  .accounts:empty {
    display: none;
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
    color: var(--on-accent);
    background: var(--muted);
  }
  .site.chesscom,
  .site.pgn {
    background: var(--accent);
  }
  .acc-actions,
  .add {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
    align-items: center;
  }
  .add input {
    flex: 1;
    min-width: 10rem;
  }
  .since,
  .otb-toggle {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  input[type='date'] {
    min-height: 36px;
  }
  .pgn-import {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    flex-wrap: wrap;
  }
</style>
