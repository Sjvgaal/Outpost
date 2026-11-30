<script lang="ts">
  import ChangePasswordDialog from './ChangePasswordDialog.svelte';
  import { sync } from '../storage';
  import { settingsHref } from '../lib/router.svelte';

  let open = $state(false);
  let changing = $state(false);

  function openChange() {
    open = false;
    changing = true;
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
        <a role="menuitem" class="button" href={settingsHref()} onclick={() => (open = false)}>Settings</a>
        <button role="menuitem" onclick={openChange} data-testid="change-password">Change password</button>
        <button role="menuitem" onclick={logout} data-testid="logout">Log out</button>
      </div>
    {/if}
  </div>
{/if}

<ChangePasswordDialog bind:open={changing} />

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
    box-shadow: var(--shadow);
  }
  .menu :is(button, a) {
    border: none;
    background: none;
    text-align: left;
    justify-content: flex-start;
  }
  .menu :is(button, a):hover {
    background: var(--bg);
  }
</style>
