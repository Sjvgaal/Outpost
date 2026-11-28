<script lang="ts">
  import { sync } from '../storage';

  const label = $derived(
    {
      starting: '',
      local: '',
      login: 'Logged out',
      syncing: 'Syncing…',
      synced: 'Synced',
      pending: 'Waiting to sync',
      offline: 'Offline: saved on this device',
      error: 'Sync error',
    }[sync.status],
  );
</script>

{#if label}
  <button
    class="sync {sync.status}"
    onclick={() => void sync.syncAll()}
    title={sync.status === 'error' ? sync.lastError : 'Sync now'}
    data-testid="sync-badge"
    data-status={sync.status}
  >
    <span class="dot" aria-hidden="true"></span>{label}
  </button>
{/if}

<style>
  .sync {
    min-height: 32px;
    padding: 0 0.6rem;
    font-size: 0.8rem;
    border-radius: 999px;
    color: var(--muted);
    gap: 0.35rem;
  }
  .dot {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 50%;
    background: #a0aec0;
  }
  .synced .dot {
    background: #38a169;
  }
  .syncing .dot,
  .pending .dot {
    background: #d69e2e;
  }
  .offline .dot {
    background: #718096;
  }
  .error .dot,
  .login .dot {
    background: #e53e3e;
  }
</style>
