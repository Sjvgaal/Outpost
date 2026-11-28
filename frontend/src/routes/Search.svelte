<script lang="ts">
  import NoteRefLink from '../components/NoteRefLink.svelte';
  import { storage, sync } from '../storage';
  import { search, type Idea } from '../core/ideas';
  import type { Course } from '../core/types';
  import { loadAllCourses } from '../lib/all-courses';
  import { libraryHref, router, searchHref } from '../lib/router.svelte';

  interface Props {
    query: string;
  }
  let { query }: Props = $props();

  // svelte-ignore state_referenced_locally
  let q = $state(query);
  let ideas = $state.raw<Idea[]>([]);
  let courses = $state.raw<Course[]>([]);
  let loaded = $state(false);

  $effect(() => {
    void sync.version;
    void Promise.all([storage.listIdeas(), loadAllCourses()]).then(([i, c]) => {
      ideas = i;
      courses = c;
      loaded = true;
    });
  });

  // Debounced: results follow typing; the address follows too (so Back works).
  // svelte-ignore state_referenced_locally
  let shown = $state(query);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const value = q;
    clearTimeout(timer);
    timer = setTimeout(() => {
      shown = value;
      router.go(searchHref(value), true);
    }, 200);
    return () => clearTimeout(timer);
  });

  const hits = $derived(loaded ? search(shown, courses, ideas) : []);
</script>

<header class="s-header">
  <a class="button icon" href={libraryHref()} aria-label="Library">←</a>
  <!-- svelte-ignore a11y_autofocus -->
  <input
    type="search"
    bind:value={q}
    placeholder="Search notes and ideas (#tag for tags)"
    autofocus
    data-testid="search-input"
  />
</header>

<main class="results">
  {#if !loaded}
    <p class="muted">Loading…</p>
  {:else if !shown.trim()}
    <p class="muted">
      Searches every position note, move note and idea in all your courses. All words must appear, in any order. Start
      with # to search tags, e.g. <code>#critical</code>.
    </p>
  {:else}
    <p class="muted small" data-testid="search-count">{hits.length} result{hits.length === 1 ? '' : 's'}</p>
    <ul class="list" data-testid="search-results">
      {#each hits as h, i (i)}
        <NoteRefLink ref={h.ref} snippet={h.snippet} tag={h.tag} />
      {/each}
    </ul>
  {/if}
</main>

<style>
  .s-header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    max-width: 60rem;
    margin: 0 auto;
    padding: max(1rem, env(safe-area-inset-top)) 1rem 0.5rem;
  }
  .s-header input {
    flex: 1;
    font-size: 1.05rem;
  }
  .results {
    max-width: 60rem;
    margin: 0.5rem auto 4rem;
    padding: 0 1rem;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.85rem;
  }
</style>
