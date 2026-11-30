<script lang="ts">
  /** All settings in one place (#/settings, #/settings/<section>). */
  import AppearanceSettings from '../components/AppearanceSettings.svelte';
  import GameAccounts from '../components/GameAccounts.svelte';
  import ChangePasswordDialog from '../components/ChangePasswordDialog.svelte';
  import SyncBadge from '../components/SyncBadge.svelte';
  import { prefs } from '../lib/prefs.svelte';
  import { libraryHref, settingsHref } from '../lib/router.svelte';
  import { sync } from '../storage';
  import { explorer } from '../explorer/client.svelte';
  import { tick } from 'svelte';

  let { section = '' }: { section?: string } = $props();

  const SECTIONS = [
    { id: 'appearance', label: 'Appearance' },
    { id: 'course', label: 'Course page' },
    { id: 'engine', label: 'Engine and play' },
    { id: 'accounts', label: 'Game accounts' },
    { id: 'account', label: sync.user ? 'Your account' : 'Data' },
  ];

  // Deep links (#/settings/accounts) scroll to their section.
  $effect(() => {
    const id = section;
    if (!id) return;
    void tick().then(() => document.getElementById(`settings-${id}`)?.scrollIntoView({ block: 'start' }));
  });

  let changing = $state(false);

  async function logout() {
    const unsynced = sync.status === 'pending' || sync.status === 'offline';
    if (unsynced && !confirm('Some changes have not reached the server yet. Log out anyway? They stay on this device.'))
      return;
    await sync.logout();
  }

  /** Human-readable strength, as in Play vs computer. */
  const eloLabel = (elo: number) => (elo >= 3000 ? 'full strength' : `about ${elo}`);
</script>

<header class="s-header">
  <a class="button icon" href={libraryHref()} aria-label="Library">←</a>
  <h1>Settings</h1>
</header>

<div class="settings" data-testid="settings">
  <nav class="toc" aria-label="Settings sections">
    {#each SECTIONS as s (s.id)}
      <a href={settingsHref(s.id)} class:on={section === s.id}>{s.label}</a>
    {/each}
  </nav>

  <main class="sections">
    <section class="card" id="settings-appearance">
      <h2>Appearance</h2>
      <AppearanceSettings />
    </section>

    <section class="card" id="settings-course">
      <h2>Course page</h2>
      <label class="check">
        <input
          type="checkbox"
          checked={prefs.value.autoAdvance}
          onchange={(e) => prefs.set('autoAdvance', e.currentTarget.checked)}
        />
        <span>
          Auto-advance through my main move <small>after tapping a row, play your prepared reply for you</small>
        </span>
      </label>
      <label class="check">
        <input
          type="checkbox"
          checked={prefs.value.showArrows}
          onchange={(e) => prefs.set('showArrows', e.currentTarget.checked)}
        />
        <span>Show arrows for prepared replies</span>
      </label>
      <label class="check">
        <input
          type="checkbox"
          checked={!prefs.value.anchorCollapsed}
          onchange={(e) => prefs.set('anchorCollapsed', !e.currentTarget.checked)}
        />
        <span>Show the board of the current position at the top</span>
      </label>
      <label class="check">
        <input
          type="checkbox"
          checked={prefs.value.showMyGames}
          onchange={(e) => prefs.set('showMyGames', e.currentTarget.checked)}
        />
        <span>Show my results from my own games <small>per move, from My games</small></span>
      </label>
      <label class="between">
        <span>Popular moves not in my repertoire <small>shown dimmed after the book moves</small></span>
        <select
          value={prefs.value.gapCount}
          onchange={(e) => prefs.set('gapCount', Number(e.currentTarget.value))}
          data-testid="settings-gaps"
        >
          <option value={0}>Off</option>
          <option value={3}>Top 3</option>
          <option value={5}>Top 5</option>
          <option value={8}>Top 8</option>
        </select>
      </label>
      <p class="hint">
        The explorer database (Lichess or Masters) is set per course, in the course page's ☰ menu.
        {#if explorer.status === 'no-token'}
          The opening explorer is off: it needs a Lichess token on the server (see the manual).
        {/if}
      </p>
    </section>

    <section class="card" id="settings-engine">
      <h2>Engine and play</h2>
      <label class="check">
        <input
          type="checkbox"
          checked={prefs.value.engine}
          onchange={(e) => prefs.set('engine', e.currentTarget.checked)}
        />
        <span>Analyse the active row with the engine <small>also the Engine button on the course page</small></span>
      </label>
      <h3>Play vs computer: defaults</h3>
      <label class="field">
        <span>Opponent strength: <strong>{eloLabel(prefs.value.playElo)}</strong></span>
        <input
          type="range"
          min="800"
          max="3000"
          step="50"
          value={prefs.value.playElo}
          onchange={(e) => prefs.set('playElo', Number(e.currentTarget.value))}
        />
      </label>
      <label class="between">
        <span>Time per move</span>
        <select value={prefs.value.playMoveMs} onchange={(e) => prefs.set('playMoveMs', Number(e.currentTarget.value))}>
          <option value={300}>0.3 s</option>
          <option value={1000}>1 s</option>
          <option value={2000}>2 s</option>
          <option value={5000}>5 s</option>
        </select>
      </label>
      <label class="between">
        <span>Opponent style</span>
        <select
          value={prefs.value.playStyle}
          onchange={(e) => prefs.set('playStyle', e.currentTarget.value as 'human' | 'engine')}
        >
          <option value="human">Human-like, then engine</option>
          <option value="engine">Engine from the first move</option>
        </select>
      </label>
      {#if prefs.value.playStyle === 'human'}
        <label class="between">
          <span>Play popular explorer moves while the position has at least</span>
          <span class="inline">
            <input
              type="number"
              min="1"
              max="100000"
              value={prefs.value.playMinGames}
              onchange={(e) => prefs.set('playMinGames', Math.max(1, Number(e.currentTarget.value) || 1))}
            />
            games
          </span>
        </label>
      {/if}
    </section>

    <section class="card" id="settings-accounts">
      <h2>Game accounts</h2>
      <GameAccounts />
    </section>

    <section class="card" id="settings-account">
      {#if sync.user}
        <h2>Your account</h2>
        <div class="me">
          <span>Logged in as <strong data-testid="settings-username">{sync.user.username}</strong></span>
          <SyncBadge />
        </div>
        <div class="buttons">
          <button onclick={() => (changing = true)} data-testid="settings-change-password">Change password</button>
          <button class="danger" onclick={logout} data-testid="settings-logout">Log out</button>
        </div>
        <p class="hint">
          Changing your password logs you out on your other devices. Your courses, games and notes live on your server,
          and every device keeps a copy so the app also works offline.
        </p>
      {:else}
        <h2>Data</h2>
        <p class="hint">
          Outpost runs without a server here: everything is stored in this browser only. Export your courses now and
          then (⋯ menu on a course → Export) to keep a backup, or run Outpost on your own server for accounts and sync
          (see the manual).
        </p>
      {/if}
    </section>
  </main>
</div>

<ChangePasswordDialog bind:open={changing} />

<style>
  .s-header {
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
  .settings {
    max-width: 72rem;
    margin: 0.5rem auto 4rem;
    padding: 0 1rem;
    display: grid;
    grid-template-columns: 12rem minmax(0, 1fr);
    gap: 1.5rem;
    align-items: start;
  }
  .toc {
    position: sticky;
    top: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .toc a {
    padding: 0.45rem 0.7rem;
    border-radius: 8px;
    color: var(--fg);
    text-decoration: none;
  }
  .toc a:hover,
  .toc a.on {
    background: var(--card);
  }
  .toc a.on {
    color: var(--accent);
    font-weight: 600;
  }
  @media (max-width: 760px) {
    .settings {
      grid-template-columns: minmax(0, 1fr);
    }
    .toc {
      position: static;
      flex-direction: row;
      flex-wrap: wrap;
    }
  }
  .sections {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 1.1rem 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    scroll-margin-top: 1rem;
  }
  h2 {
    margin: 0;
    font-size: 1.15rem;
  }
  h3 {
    margin: 0.4rem 0 0;
    font-size: 0.95rem;
  }
  .check {
    display: flex;
    gap: 0.6rem;
    align-items: baseline;
  }
  .between {
    display: flex;
    gap: 1rem;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
  }
  small {
    display: block;
    color: var(--muted);
    font-size: 0.8rem;
  }
  .inline {
    display: inline-flex;
    gap: 0.4rem;
    align-items: center;
  }
  .inline input {
    width: 6rem;
  }
  .hint {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  .me {
    display: flex;
    gap: 0.8rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .buttons {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
</style>
