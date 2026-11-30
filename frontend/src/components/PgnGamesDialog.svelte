<script lang="ts">
  /** Import games you played from a PGN file (tournament games, other sites). */
  import Dialog from './Dialog.svelte';
  import { pickFile } from '../lib/files';
  import { storage } from '../storage';
  import { newId } from '../core/course';
  import { gamesFromPgn, pgnPlayers, type GameAccount } from '../core/games';
  import { myGames } from '../games/my-games.svelte';
  import { toasts } from '../lib/toast.svelte';

  let { open = $bindable(false) }: { open?: boolean } = $props();

  let text = $state('');
  let me = $state('');
  let otb = $state(true);
  let busy = $state(false);
  const names = $derived(text.trim() ? pgnPlayers(text) : []);
  $effect(() => {
    if (names.length && !names.some((p) => p.name === me)) me = names[0]!.name;
  });
  $effect(() => {
    if (open) {
      text = '';
      me = '';
      otb = true;
    }
  });

  async function loadFile() {
    const file = await pickFile('.pgn,application/vnd.chess-pgn,text/plain');
    if (file) text = await file.text();
  }

  async function importGames() {
    if (!me) return;
    busy = true;
    try {
      const accounts = await storage.listAccounts();
      let acc = accounts.find((a) => a.site === 'pgn' && a.username.toLowerCase() === me.toLowerCase());
      acc ??= { id: newId(), site: 'pgn', username: me, addedAt: new Date().toISOString(), gameCount: 0 };
      // Games you mark as over-the-board make the whole account an OTB account.
      if (otb) acc = { ...acc, otb: true } satisfies GameAccount;
      const games = gamesFromPgn(text, acc);
      await storage.putAccount(acc); // with a server, the account must exist before its games
      await storage.putGames(games);
      await storage.putAccount({
        ...acc,
        gameCount: await storage.countGames(acc.id),
        lastSyncAt: new Date().toISOString(),
      });
      open = false;
      myGames.invalidate();
      toasts.show(`Imported ${games.length} game${games.length === 1 ? '' : 's'} played by ${me}`);
    } catch (e) {
      toasts.error(
        e instanceof TypeError ? 'Your server cannot be reached; try again when you are online.' : String(e),
      );
    } finally {
      busy = false;
    }
  }
</script>

<Dialog {open} onclose={() => (open = false)} title="Import games from PGN" testid="pgn-games-dialog">
  <label class="field">
    <span>Paste PGN, or <button class="small" onclick={loadFile}>choose a file…</button></span>
    <textarea bind:value={text} rows="8" placeholder="[Event ...]" data-testid="pgn-games-text"></textarea>
  </label>
  {#if names.length}
    <label class="field">
      <span>Which player are you?</span>
      <select bind:value={me} data-testid="pgn-games-me">
        {#each names as p (p.name)}
          <option value={p.name}>{p.name} ({p.games} {p.games === 1 ? 'game' : 'games'})</option>
        {/each}
      </select>
    </label>
  {/if}
  <label class="check">
    <input type="checkbox" bind:checked={otb} data-testid="pgn-games-otb" />
    These are over-the-board games
  </label>
  {#snippet actions()}
    <button onclick={() => (open = false)}>Cancel</button>
    <button class="primary" onclick={importGames} disabled={!me || busy} data-testid="pgn-games-import">Import</button>
  {/snippet}
</Dialog>

<style>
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
  .check {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
</style>
