<script lang="ts">
  import { storage, sync } from '../storage';
  import { backlinks, findIdea, type Idea } from '../core/ideas';
  import { newId } from '../core/course';
  import type { Course } from '../core/types';
  import { loadAllCourses } from '../lib/all-courses';
  import { ideaHref, libraryHref, router, searchHref } from '../lib/router.svelte';
  import { toasts } from '../lib/toast.svelte';

  let ideas = $state<Idea[]>([]);
  let courses = $state.raw<Course[]>([]);
  let title = $state('');
  let query = $state('');

  $effect(() => {
    void sync.version;
    void storage.listIdeas().then((i) => (ideas = i));
    void loadAllCourses().then((c) => (courses = c));
  });

  const linkCount = (i: Idea) => backlinks(i.title, courses, ideas).length;

  async function create() {
    const t = title.trim();
    if (!t) return;
    if (findIdea(ideas, t)) {
      toasts.error('An idea with that title already exists.');
      return;
    }
    const ts = new Date().toISOString();
    await storage.putIdea({ id: newId(), title: t, body: '', createdAt: ts, updatedAt: ts });
    title = '';
    router.go(ideaHref(t));
  }

  const excerpt = (body: string) =>
    body
      .replace(/[#*_>`[\]]/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, 140);
</script>

<header class="i-header">
  <a class="button icon" href={libraryHref()} aria-label="Library">←</a>
  <h1>Ideas</h1>
  <form class="search" onsubmit={(e) => (e.preventDefault(), router.go(searchHref(query)))}>
    <input type="search" bind:value={query} placeholder="Search all notes…" />
  </form>
</header>

<main class="ideas">
  <p class="muted">
    Notes on plans and structures, e.g. “Minority attack”. Link to one from any note with
    <code>[[Minority attack]]</code>; each idea lists every position that links to it.
  </p>
  <form class="new" onsubmit={(e) => (e.preventDefault(), create())}>
    <input bind:value={title} placeholder="New idea title" data-testid="new-idea-title" />
    <button class="primary" type="submit" disabled={!title.trim()} data-testid="new-idea">New idea</button>
  </form>
  {#if !ideas.length}
    <p class="muted">No ideas yet.</p>
  {:else}
    <ul class="list" data-testid="idea-list">
      {#each ideas as i (i.id)}
        <li>
          <a href={ideaHref(i.title)}>{i.title}</a>
          <span class="muted small">
            {linkCount(i)} link{linkCount(i) === 1 ? '' : 's'}{#if i.body}
              · {excerpt(i.body)}{/if}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  .i-header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    max-width: 60rem;
    margin: 0 auto;
    padding: max(1rem, env(safe-area-inset-top)) 1rem 0.5rem;
  }
  h1 {
    margin: 0;
    flex: 1;
    font-size: 1.6rem;
  }
  .search input {
    width: min(18rem, 40vw);
  }
  .ideas {
    max-width: 60rem;
    margin: 0.5rem auto 4rem;
    padding: 0 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }
  .muted {
    color: var(--muted);
    margin: 0;
  }
  .small {
    font-size: 0.85rem;
  }
  .new {
    display: flex;
    gap: 0.5rem;
  }
  .new input {
    flex: 1;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .list li {
    display: flex;
    flex-direction: column;
    padding: 0.6rem 0;
    border-bottom: 1px solid var(--border);
  }
  .list a {
    font-weight: 600;
    color: inherit;
  }
</style>
