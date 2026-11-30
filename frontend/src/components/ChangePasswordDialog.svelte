<script lang="ts">
  /** Change your password (with a server). Ends your sessions on other devices. */
  import Dialog from './Dialog.svelte';
  import { api, ApiError } from '../storage/server';
  import { toasts } from '../lib/toast.svelte';

  let { open = $bindable(false) }: { open?: boolean } = $props();

  let current = $state('');
  let next = $state('');
  let repeat = $state('');
  let error = $state('');
  let busy = $state(false);

  $effect(() => {
    if (open) current = next = repeat = error = '';
  });

  async function changePassword() {
    if (next.length < 8 || next !== repeat) return;
    busy = true;
    error = '';
    try {
      await api.changePassword(current, next);
      open = false;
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
</script>

<Dialog {open} title="Change password" onclose={() => (open = false)} testid="password-dialog">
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
    <button onclick={() => (open = false)}>Cancel</button>
    <button class="primary" disabled={busy || !current || next.length < 8 || next !== repeat} onclick={changePassword}>
      Change password
    </button>
  {/snippet}
</Dialog>

<style>
  .hint {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  .error {
    color: var(--danger);
    margin: 0;
  }
</style>
