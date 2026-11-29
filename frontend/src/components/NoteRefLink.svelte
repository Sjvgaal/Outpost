<script lang="ts">
  import type { NoteRef } from '../core/ideas';
  import { courseHref, ideaHref } from '../lib/router.svelte';

  interface Props {
    ref: NoteRef;
    /** Excerpt with the match wrapped in « », or plain text. */
    snippet?: string;
    tag?: string | undefined;
  }
  let { ref, snippet = '', tag }: Props = $props();

  const parts = $derived(snippet.split(/[«»]/));
</script>

<li class="ref" data-testid="note-ref">
  {#if ref.kind === 'idea'}
    <a href={ideaHref(ref.idea.title)} class="head"><span class="kind idea">idea</span>{ref.idea.title}</a>
  {:else}
    <a href={courseHref(ref.courseId, ref.path)} class="head">
      <span class="kind">{ref.kind === 'move' ? 'move note' : 'position'}</span>
      <span class="course">{ref.courseTitle}</span>
      <span class="line">{ref.line}</span>
    </a>
  {/if}
  {#if tag}<span class="tag">#{tag}</span>{/if}
  {#if snippet}
    <p class="snippet">
      {#each parts as p, i (i)}{#if i % 2 === 1}<mark>{p}</mark>{:else}{p}{/if}{/each}
    </p>
  {/if}
</li>

<style>
  .ref {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.55rem 0;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }
  .head {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    flex-wrap: wrap;
    color: inherit;
    text-decoration: none;
  }
  .kind {
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0 0.3rem;
  }
  .kind.idea {
    color: var(--tag-review);
    border-color: var(--tag-review);
  }
  .course {
    font-weight: 600;
  }
  .line {
    color: var(--accent);
  }
  .tag {
    font-size: 0.8rem;
    color: #b7791f;
  }
  .snippet {
    margin: 0;
    font-size: 0.88rem;
    color: var(--muted);
  }
  mark {
    background: color-mix(in srgb, #ecc94b 45%, transparent);
    color: inherit;
    border-radius: 2px;
  }
</style>
