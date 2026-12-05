<script lang="ts" module>
  export type TileAction =
    'rename' | 'cover' | 'cover-reset' | 'duplicate' | 'duplicate-moves' | 'export' | 'export-pgn' | 'delete';
</script>

<script lang="ts">
  import Board from './Board.svelte';
  import { keyToFen } from '../core/fen-key';
  import { courseHref, trainHref } from '../lib/router.svelte';
  import type { CourseSummary } from '../storage';

  interface Props {
    course: CourseSummary;
    /** Trainer cards due now. */
    due?: number;
    onaction: (action: TileAction, course: CourseSummary) => void;
  }
  let { course, onaction, due = 0 }: Props = $props();
  let menu: HTMLDetailsElement | undefined = $state();

  function act(a: TileAction) {
    if (menu) menu.open = false;
    onaction(a, course);
  }

  function relative(iso: string | null): string {
    if (!iso) return 'Not studied yet';
    const diff = Date.now() - new Date(iso).getTime();
    const day = 86_400_000;
    if (diff < 60_000) return 'Studied just now';
    if (diff < 3_600_000) return `Studied ${Math.round(diff / 60_000)} min ago`;
    if (diff < day) return `Studied ${Math.round(diff / 3_600_000)} h ago`;
    if (diff < 2 * day) return 'Studied yesterday';
    if (diff < 30 * day) return `Studied ${Math.round(diff / day)} days ago`;
    return `Studied ${new Date(iso).toLocaleDateString()}`;
  }
</script>

<article class="tile" data-testid="course-tile" data-title={course.title}>
  <a class="cover" href={courseHref(course.id)} aria-label="Open {course.title}">
    {#if course.cover}
      <img src={course.cover.dataUrl} alt="" />
    {:else}
      <Board fen={keyToFen(course.rootKey)} orientation={course.side} viewOnly />
    {/if}
  </a>
  <div class="info">
    <a class="title" href={courseHref(course.id)}>{course.title}</a>
    <div class="meta">
      <span class="side {course.side}">{course.side === 'white' ? 'White' : 'Black'}</span>
      <span>{course.positions} position{course.positions === 1 ? '' : 's'}</span>
    </div>
    <div class="meta">
      {relative(course.lastStudiedAt)}
      {#if due > 0}<a class="due" href={trainHref(course.id)} data-testid="tile-due">{due} due</a>{/if}
    </div>
  </div>
  <details class="menu" bind:this={menu}>
    <summary class="button icon" aria-label="Course menu" data-testid="tile-menu">⋯</summary>
    <div class="menu-body">
      <a class="button" href={trainHref(course.id)}>Train</a>
      <button onclick={() => act('rename')}>Rename</button>
      <button onclick={() => act('cover')}>Change cover…</button>
      {#if course.cover}<button onclick={() => act('cover-reset')}>Use board as cover</button>{/if}
      <button onclick={() => act('duplicate')}>Duplicate</button>
      <button
        onclick={() => act('duplicate-moves')}
        title="A copy with the moves and tags, without any notes"
        data-testid="duplicate-moves"
      >
        Duplicate without notes
      </button>
      <button onclick={() => act('export')} data-testid="export-course">Export (.outpost.json)</button>
      <button onclick={() => act('export-pgn')}>Export PGN</button>
      <button class="danger" onclick={() => act('delete')}>Delete…</button>
    </div>
  </details>
</article>

<style>
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: visible;
  }
  .cover {
    display: block;
    aspect-ratio: 1;
    border-radius: 12px 12px 0 0;
    overflow: hidden;
    pointer-events: auto;
  }
  .cover :global(.cg-wrap) {
    pointer-events: none;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .info {
    padding: 0.7rem 0.9rem 0.9rem;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .title {
    font-weight: 650;
    font-size: 1.05rem;
    color: inherit;
    text-decoration: none;
    padding-right: 2.5rem;
  }
  .meta {
    display: flex;
    gap: 0.6rem;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .due {
    margin-left: auto;
    background: #b7791f;
    color: #fff;
    border-radius: 999px;
    padding: 0 0.5rem;
    text-decoration: none;
    font-size: 0.8rem;
  }
  .side {
    padding: 0 0.45rem;
    border-radius: 4px;
    border: 1px solid var(--border);
  }
  .side.white {
    background: #fff;
    color: #222;
  }
  .side.black {
    background: #222;
    color: #fff;
  }
  .menu {
    position: absolute;
    right: 0.4rem;
    bottom: 0.4rem;
  }
  .menu summary {
    list-style: none;
  }
  .menu summary::-webkit-details-marker {
    display: none;
  }
  .menu-body {
    position: absolute;
    right: 0;
    bottom: calc(100% + 0.3rem);
    z-index: 20;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.35rem;
    display: flex;
    flex-direction: column;
    min-width: 13rem;
    box-shadow: 0 8px 28px rgb(0 0 0 / 0.2);
  }
  .menu-body .button,
  .menu-body button {
    border: none;
    background: none;
    text-align: left;
    justify-content: flex-start;
  }
  .menu-body button:hover {
    background: var(--bg);
  }
</style>
