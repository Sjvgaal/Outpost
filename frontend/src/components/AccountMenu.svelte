<script lang="ts">
  import Dialog from './Dialog.svelte';
  import { sync } from '../storage';
  import { api, ApiError } from '../storage/server';
  import { toasts } from '../lib/toast.svelte';

  let open = $state(false);
  let changing = $state(false);
  let current = $state('');
  let next = $state('');
  let repeat = $state('');
  let error = $state('');
  let busy = $state(false);

  function openChange() {
    open = false;
    current = next = repeat = error = '';
    changing = true;
  }

  async function changePassword() {
    if (next.length < 8 || next !== repeat) return;
    busy = true;
    error = '';
    try {
      await api.changePassword(current, next);
      changing = false;
      toasts.show('Password changed. Your other devices will ask you to log in again.');
    } catch (e) {
      error =
        e instanceof ApiError && e.status === 403
          ? 'Your current password is wrong.'
          : e instanceof ApiError
            ? e.message
            : 'Could not reach the server.';
    } finally {
      busy = false;
    }
  }

  async function logout() {
    const unsynced = sync.status === 'pending' || sync.status === 'offline';
    if (unsynced && !confirm('Some changes have not reached the server yet. Log out anyway? They stay on this device.'))
      return;
    await sync.logout();
  }
</script>

{#if sync.user}
  <div class="account">
    <button class="who" onclick={() => (open = !open)} aria-expanded={open} data-testid="account-menu">
      {sync.user.username} ▾
    </button>
    {#if open}
      <div class="menu" role="menu">
        <button role="menuitem" onclick={openChange} data-testid="change-password">Change password</button>
        <button role="menuitem" onclick={logout} data-testid="logout">Log out</button>
      </div>
    {/if}
  </div>
{/if}

<Dialog open={changing} title="Change password" onclose={() => (changing = false)} testid="password-dialog">
  <input type="password" bind:value={current} placeholder="Current password" autocomplete="current-password" />
  <input
    type="password"
    bind:value={next}
    placeholder="New password (at least 8 characters)"
    autocomplete="new-password"
  />
  <input type="password" bind:value={repeat} placeholder="Repeat new password" autocomplete="new-password" />
  {#if repeat && repeat !== next}<p class="hint">The new passwords differ.</p>{/if}
  {#if error}<p class="error">{error}</p>{/if}
  {#snippet actions()}
    <button onclick={() => (changing = false)}>Cancel</button>
    <button class="primary" disabled={busy || !current || next.length < 8 || next !== repeat} onclick={changePassword}>
      Change password
    </button>
  {/snippet}
</Dialog>

<style>
  .account {
    position: relative;
  }
  .who {
    min-height: 32px;
    padding: 0 0.6rem;
    font-size: 0.85rem;
    border-radius: 999px;
  }
  .menu {
    position: absolute;
    top: calc(100% + 0.3rem);
    left: 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    min-width: 11rem;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.3rem;
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.15);
  }
  .menu button {
    border: none;
    background: none;
    text-align: left;
    justify-content: flex-start;
  }
  .menu button:hover {
    background: var(--bg);
  }
  .hint {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  .error {
    color: #c53030;
    margin: 0;
  }
</style>
