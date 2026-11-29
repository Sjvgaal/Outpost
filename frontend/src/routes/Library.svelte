<script lang="ts">
  import { flip } from 'svelte/animate';
  import { fade, scale } from 'svelte/transition';
  import CourseTile, { type TileAction } from '../components/CourseTile.svelte';
  import NewCourseDialog from '../components/NewCourseDialog.svelte';
  import Dialog from '../components/Dialog.svelte';
  import { storage, sync, type CourseSummary } from '../storage';
  import SyncBadge from '../components/SyncBadge.svelte';
  import AccountMenu from '../components/AccountMenu.svelte';
  import { duplicateCourse } from '../core/course';
  import { courseFileName, parseCourseFile, serializeCourse } from '../core/course-file';
  import { courseFromPgn, exportPgn } from '../core/pgn';
  import type { Course, Side } from '../core/types';
  import { downloadText, imageToDataUrl, pickFile } from '../lib/files';
  import { courseHref, gamesHref, ideasHref, router, searchHref } from '../lib/router.svelte';
  import { toasts } from '../lib/toast.svelte';
  import { ms } from '../lib/motion';

  let courses = $state<CourseSummary[] | undefined>();
  let newOpen = $state(false);

  // PGN import dialog
  let pgnText = $state('');
  let pgnTitle = $state('');
  let pgnSide = $state<Side>('white');
  let pgnOpen = $state(false);

  // Rename / delete dialogs
  let renaming = $state<CourseSummary | undefined>();
  let renameTitle = $state('');
  let deleting = $state<CourseSummary | undefined>();

  /** Trainer cards due now, per course. */
  let due = $state<Record<string, number>>({});

  async function refresh() {
    courses = await storage.listCourses();
    const now = new Date().toISOString();
    const entries = await Promise.all(
      courses.map(
        async (c) => [c.id, Object.values(await storage.getCards(c.id)).filter((k) => k.due <= now).length] as const,
      ),
    );
    due = Object.fromEntries(entries);
  }
  // Reload when sync brings in changes from other devices.
  $effect(() => {
    void sync.version;
    void refresh();
  });

  async function withCourse(id: string, fn: (c: Course) => Promise<void> | void) {
    const c = await storage.getCourse(id);
    if (!c) return toasts.error('Course not found');
    await fn(c);
  }

  async function save(course: Course) {
    await storage.putCourse(course);
    await refresh();
  }

  async function onCreate(course: Course) {
    newOpen = false;
    await save(course);
    router.go(courseHref(course.id));
  }

  async function importCourse() {
    const file = await pickFile('.json,.outpost.json,.chessrep.json,application/json');
    if (!file) return;
    try {
      let course = parseCourseFile(await file.text());
      const existing = await storage.getCourse(course.id);
      if (
        existing &&
        !confirm(`"${existing.title}" already exists. Replace it?\n\nCancel imports it as a copy instead.`)
      ) {
        course = duplicateCourse(course, course.title);
      }
      await save(course);
      toasts.show(`Imported "${course.title}"`);
    } catch (e) {
      toasts.error(`Import failed: ${(e as Error).message}`);
    }
  }

  async function pickPgn() {
    const file = await pickFile('.pgn,application/vnd.chess-pgn,text/plain');
    if (!file) return;
    pgnText = await file.text();
    const event = /\[Event "([^"]*)"\]/.exec(pgnText)?.[1];
    pgnTitle = event && event !== '?' ? event : file.name.replace(/\.pgn$/i, '');
    pgnSide = /\[Orientation "black"\]/.test(pgnText) ? 'black' : 'white';
    pgnOpen = true;
  }

  async function importPgn() {
    try {
      const { course, result } = courseFromPgn(pgnText, { title: pgnTitle, side: pgnSide });
      pgnOpen = false;
      await save(course);
      const warn = result.warnings.length
        ? ` (${result.warnings.length} warning${result.warnings.length > 1 ? 's' : ''})`
        : '';
      toasts.show(
        `Imported ${result.movesAdded} moves from ${result.games} game${result.games === 1 ? '' : 's'}${warn}`,
      );
      for (const w of result.warnings.slice(0, 3)) toasts.error(w);
    } catch (e) {
      toasts.error(`PGN import failed: ${(e as Error).message}`);
    }
  }

  async function onaction(action: TileAction, s: CourseSummary) {
    switch (action) {
      case 'rename':
        renaming = s;
        renameTitle = s.title;
        break;
      case 'delete':
        deleting = s;
        break;
      case 'duplicate':
        await withCourse(s.id, (c) => save(duplicateCourse(c)));
        break;
      case 'export':
        await withCourse(s.id, (c) => downloadText(courseFileName(c), serializeCourse(c)));
        break;
      case 'export-pgn':
        await withCourse(s.id, (c) =>
          downloadText(
            courseFileName(c).replace(/\.outpost\.json$/, '.pgn'),
            exportPgn(c),
            'application/vnd.chess-pgn',
          ),
        );
        break;
      case 'cover': {
        const file = await pickFile('image/*');
        if (!file) return;
        const dataUrl = await imageToDataUrl(file);
        await withCourse(s.id, (c) =>
          save({ ...c, cover: { type: 'image', dataUrl }, updatedAt: new Date().toISOString() }),
        );
        break;
      }
      case 'cover-reset':
        await withCourse(s.id, (c) => save({ ...c, cover: null, updatedAt: new Date().toISOString() }));
        break;
    }
  }

  async function doRename() {
    const s = renaming;
    renaming = undefined;
    if (!s || !renameTitle.trim()) return;
    await withCourse(s.id, (c) => save({ ...c, title: renameTitle.trim(), updatedAt: new Date().toISOString() }));
  }

  async function doDelete() {
    const s = deleting;
    deleting = undefined;
    if (!s) return;
    const backup = await storage.getCourse(s.id);
    await storage.deleteCourse(s.id);
    await refresh();
    toasts.show(`Deleted "${s.title}"`, {
      action: backup ? { label: 'Undo', run: () => void save(backup) } : undefined,
    });
  }
  import AppearanceSettings from '../components/AppearanceSettings.svelte';
</script>

<header class="lib-header">
  <h1>Outpost</h1>
  <AccountMenu />
  <SyncBadge />
  <div class="actions">
    <button class="primary" onclick={() => (newOpen = true)} data-testid="new-course">New course</button>
    <button onclick={importCourse} data-testid="import-course">Import course</button>
    <button onclick={pickPgn}>Import PGN</button>
    <a class="button" href={gamesHref()} data-testid="my-games">My games</a>
    <a class="button" href={ideasHref()} data-testid="ideas-link">Ideas</a>
    <a class="button icon" href={searchHref()} aria-label="Search notes" title="Search notes" data-testid="search-link">
      🔍
    </a>
    <details class="appearance-menu">
      <summary class="button" data-testid="appearance-menu">Appearance</summary>
      <div class="appearance-body">
        <AppearanceSettings />
      </div>
    </details>
  </div>
</header>

<main class="library">
  {#if courses && courses.length === 0}
    <div class="empty" in:fade={{ duration: ms(200) }}>
      <h2>No courses yet</h2>
      <p>Create a course and add moves by playing them on the boards, or import a PGN you own.</p>
      <button class="primary" onclick={() => (newOpen = true)}>New course</button>
    </div>
  {:else if courses}
    <div class="grid">
      {#each courses as c (c.id)}
        <div animate:flip={{ duration: ms(250) }} in:scale={{ start: 0.96, duration: ms(200) }}>
          <CourseTile course={c} {onaction} due={due[c.id] ?? 0} />
        </div>
      {/each}
    </div>
  {/if}
</main>

<NewCourseDialog open={newOpen} onclose={() => (newOpen = false)} oncreate={onCreate} />

<Dialog open={pgnOpen} onclose={() => (pgnOpen = false)} title="Import PGN as new course">
  <label class="field"><span>Title</span><input bind:value={pgnTitle} /></label>
  <fieldset class="field">
    <legend>Repertoire side</legend>
    <label><input type="radio" bind:group={pgnSide} value="white" /> White</label>
    <label><input type="radio" bind:group={pgnSide} value="black" /> Black</label>
  </fieldset>
  <p class="muted">All variations are merged into the course; comments become notes.</p>
  {#snippet actions()}
    <button onclick={() => (pgnOpen = false)}>Cancel</button>
    <button class="primary" onclick={importPgn}>Import</button>
  {/snippet}
</Dialog>

<Dialog open={!!renaming} onclose={() => (renaming = undefined)} title="Rename course">
  <label class="field">
    <span>Title</span>
    <input bind:value={renameTitle} onkeydown={(e) => e.key === 'Enter' && doRename()} />
  </label>
  {#snippet actions()}
    <button onclick={() => (renaming = undefined)}>Cancel</button>
    <button class="primary" onclick={doRename}>Rename</button>
  {/snippet}
</Dialog>

<Dialog open={!!deleting} onclose={() => (deleting = undefined)} title="Delete course?">
  <p>“{deleting?.title}” and all its notes will be deleted. Export it first if you want a backup.</p>
  {#snippet actions()}
    <button onclick={() => (deleting = undefined)}>Cancel</button>
    <button class="danger-fill" onclick={doDelete} data-testid="confirm-delete">Delete</button>
  {/snippet}
</Dialog>

<style>
  .lib-header {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
    max-width: 72rem;
    margin: 0 auto;
    padding: max(1rem, env(safe-area-inset-top)) 1rem 0.5rem;
  }
  h1 {
    margin: 0;
    flex: 1;
    font-size: 1.6rem;
  }
  .actions {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .appearance-menu {
    position: relative;
  }
  .appearance-menu summary {
    list-style: none;
  }
  .appearance-menu summary::-webkit-details-marker {
    display: none;
  }
  .appearance-body {
    position: absolute;
    right: 0;
    top: calc(100% + 0.4rem);
    z-index: 20;
    width: 20rem;
    max-width: calc(100vw - 2rem);
    padding: 0.75rem;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
  }
  .library {
    max-width: 72rem;
    margin: 1rem auto 4rem;
    padding: 0 1rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 1rem;
  }
  .empty {
    text-align: center;
    padding: 4rem 1rem;
  }
  .muted {
    color: var(--muted);
    margin: 0;
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0;
    display: flex;
    gap: 1rem;
    align-items: center;
  }
</style>
