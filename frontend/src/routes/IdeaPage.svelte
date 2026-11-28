<script lang="ts">
  import NoteEditor from '../components/NoteEditor.svelte';
  import NoteRefLink from '../components/NoteRefLink.svelte';
  import { storage, sync } from '../storage';
  import { backlinks, findIdea, type Idea, type NoteRef } from '../core/ideas';
  import { newId } from '../core/course';
  import type { Course } from '../core/types';
  import { loadAllCourses } from '../lib/all-courses';
  import { ideaHref, ideasHref, router } from '../lib/router.svelte';
  import { toasts } from '../lib/toast.svelte';

  interface Props {
    title: string;
  }
  let { title }: Props = $props();

  let ideas = $state<Idea[]>([]);
  let courses = $state.raw<Course[]>([]);
  let loaded = $state(false);
  let renaming = $state(false);
  let newTitle = $state('');

  $effect(() => {
    void sync.version;
    void Promise.all([storage.listIdeas(), loadAllCourses()]).then(([i, c]) => {
      ideas = i;
      courses = c;
      loaded = true;
    });
  });

  const idea = $derived(findIdea(ideas, title));
  const refs = $derived(idea ? backlinks(idea.title, courses, ideas) : backlinks(title, courses, ideas));
  const byCourse = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local grouping inside a derived
    const groups = new Map<string, NoteRef[]>();
    for (const r of refs) {
      const k = r.kind === 'idea' ? 'Ideas' : r.courseTitle;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    return [...groups];
  });

  async function create() {
    const ts = new Date().toISOString();
    await storage.putIdea({ id: newId(), title: title.trim(), body: '', createdAt: ts, updatedAt: ts });
    ideas = await storage.listIdeas();
  }

  async function save(body: string) {
    if (!idea) return;
    await storage.putIdea({ ...idea, body, updatedAt: new Date().toISOString() });
    ideas = await storage.listIdeas();
  }

  async function rename() {
    const t = newTitle.trim();
    renaming = false;
    if (!idea || !t || t === idea.title) return;
    if (findIdea(ideas, t)) return toasts.error('An idea with that title already exists.');
    await storage.putIdea({ ...idea, title: t, updatedAt: new Date().toISOString() });
    toasts.show('Renamed. Links that use the old title still point to it until you update them.');
    router.go(ideaHref(t), true);
  }

  async function remove() {
    if (!idea || !confirm(`Delete the idea “${idea.title}”? Links to it stay in your notes.`)) return;
    await storage.deleteIdea(idea.id);
    router.go(ideasHref());
  }
</script>

<header class="i-header">
  <a class="button icon" href={ideasHref()} aria-label="All ideas">←</a>
  {#if renaming && idea}
    <form class="rename" onsubmit={(e) => (e.preventDefault(), rename())}>
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:value={newTitle} autofocus onblur={rename} />
    </form>
  {:else}
    <h1 data-testid="idea-title">{idea?.title ?? title}</h1>
    {#if idea}
      <button class="small" onclick={() => ((newTitle = idea.title), (renaming = true))}>Rename</button>
      <button class="small danger" onclick={remove}>Delete</button>
    {/if}
  {/if}
</header>

<main class="idea">
  {#if !loaded}
    <p class="muted">Loading…</p>
  {:else if !idea}
    <div class="card">
      <p>There is no idea note called “{title}” yet.</p>
      <button class="primary" onclick={create} data-testid="create-idea">Create it</button>
    </div>
  {:else}
    <NoteEditor
      label="Idea"
      value={idea.body}
      placeholder="Plans, typical moves, model games… Link other ideas with [[Title]]."
      onsave={save}
      testid="idea-body"
    />
  {/if}

  {#if loaded}
    <section>
      <h2>Linked from {refs.length} place{refs.length === 1 ? '' : 's'}</h2>
      {#if !refs.length}
        <p class="muted small">Write <code>[[{idea?.title ?? title}]]</code> in any note to link it here.</p>
      {/if}
      {#each byCourse as [group, list] (group)}
        <h3>{group}</h3>
        <ul class="refs" data-testid="backlinks">
          {#each list as r, i (i)}
            <NoteRefLink ref={r} snippet={r.text.replace(/\s+/g, ' ').slice(0, 180)} />
          {/each}
        </ul>
      {/each}
    </section>
  {/if}
</main>

<style>
  .i-header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    max-width: 60rem;
    margin: 0 auto;
    padding: max(1rem, env(safe-area-inset-top)) 1rem 0.5rem;
  }
  h1 {
    margin: 0;
    flex: 1;
    font-size: 1.6rem;
  }
  .rename {
    flex: 1;
  }
  .rename input {
    width: 100%;
    font-size: 1.3rem;
  }
  .idea {
    max-width: 60rem;
    margin: 0.5rem auto 4rem;
    padding: 0 1rem;
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 1rem;
  }
  h2 {
    margin: 0;
    font-size: 1rem;
  }
  h3 {
    margin: 0.8rem 0 0;
    font-size: 0.9rem;
    color: var(--muted);
  }
  .refs {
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
