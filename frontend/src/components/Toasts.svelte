<script lang="ts">
  import { fly } from 'svelte/transition';
  import { toasts } from '../lib/toast.svelte';
  import { ms } from '../lib/motion';
</script>

<div class="toasts" aria-live="polite">
  {#each toasts.items as t (t.id)}
    <div
      class="toast"
      class:error={t.kind === 'error'}
      transition:fly={{ y: 20, duration: ms(180) }}
      data-testid="toast"
    >
      <span>{t.message}</span>
      {#if t.action}
        <button
          onclick={() => {
            t.action!.run();
            toasts.dismiss(t.id);
          }}
        >
          {t.action.label}
        </button>
      {/if}
      <button class="close" aria-label="Dismiss" onclick={() => toasts.dismiss(t.id)}>×</button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    bottom: max(1rem, env(safe-area-inset-bottom));
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    z-index: 100;
    width: min(32rem, calc(100vw - 2rem));
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    background: #1f2328;
    color: #fff;
    border-radius: 10px;
    padding: 0.5rem 0.5rem 0.5rem 1rem;
    box-shadow: 0 6px 24px rgb(0 0 0 / 0.25);
  }
  .toast.error {
    background: #8b1d1d;
  }
  span {
    flex: 1;
  }
  button {
    background: transparent;
    color: #8fd3ad;
    border: none;
    font: inherit;
    font-weight: 600;
    min-height: 44px;
    padding: 0 0.75rem;
    cursor: pointer;
  }
  .close {
    color: #aaa;
    font-size: 1.3rem;
  }
</style>
