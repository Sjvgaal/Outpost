<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { ms } from '../lib/motion';
  import { relayoutBoards } from '../lib/relayout';
  import { lockScroll } from '../lib/scroll-lock';

  interface Props {
    title: string;
    onclose: () => void;
    children: Snippet;
    testid?: string;
  }
  let { title, onclose, children, testid }: Props = $props();

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement)) onclose();
  }

  // No page scroll behind the overlay (iPad). Counted, so overlapping overlays can't leave it locked.
  $effect(() => lockScroll());
</script>

<svelte:window {onkeydown} />

<div class="backdrop" transition:fade={{ duration: ms(160) }}></div>
<div
  class="focus"
  role="dialog"
  aria-modal="true"
  aria-label={title}
  data-testid={testid}
  transition:fly={{ y: 24, duration: ms(220), easing: cubicOut }}
  onintroend={relayoutBoards}
>
  <header>
    <h2>{title}</h2>
    <button class="icon" onclick={onclose} aria-label="Close" data-testid="close-focus">✕</button>
  </header>
  <div class="body">{@render children()}</div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgb(0 0 0 / 0.45);
    z-index: 50;
  }
  .focus {
    position: fixed;
    inset: max(1rem, env(safe-area-inset-top)) 1rem 1rem;
    z-index: 51;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 14px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 20px 60px rgb(0 0 0 / 0.35);
  }
  @media (max-width: 1100px) {
    /* Fullscreen on iPad. */
    .focus {
      inset: 0;
      border-radius: 0;
      border: none;
      padding-top: env(safe-area-inset-top);
    }
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid var(--border);
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: 1.05rem;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
</style>
