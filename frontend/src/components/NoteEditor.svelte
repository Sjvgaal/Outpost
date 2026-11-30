<script lang="ts">
  import { renderMarkdown } from '../lib/markdown';

  interface Props {
    value: string;
    label: string;
    placeholder?: string;
    readonly?: boolean;
    dimmed?: boolean;
    /** Keep the label's case (it holds moves in SAN, where "c4" must not become "C4"). */
    plainLabel?: boolean;
    onsave?: (text: string) => void;
    testid?: string;
  }
  let {
    value,
    label,
    placeholder = 'Add a note…',
    readonly = false,
    dimmed = false,
    plainLabel = false,
    onsave,
    testid,
  }: Props = $props();

  const SAVE_DEBOUNCE = 600;
  let editing = $state(false);
  let draft = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let textarea: HTMLTextAreaElement | undefined = $state();

  const html = $derived(renderMarkdown(value));

  function start(e: Event) {
    e.stopPropagation();
    draft = value;
    editing = true;
    queueMicrotask(() => {
      textarea?.focus();
      autosize();
    });
  }

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (draft !== value) onsave?.(draft);
  }

  function oninput() {
    autosize();
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DEBOUNCE);
  }

  function finish() {
    flush();
    editing = false;
  }

  function autosize() {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight + 2}px`;
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      finish();
    }
  }
</script>

<section class="note" class:dimmed data-testid={testid}>
  <header>
    <span class="label" class:plain={plainLabel}>{label}</span>
    {#if !readonly && !editing && value.trim()}
      <button class="icon" aria-label="Edit {label.toLowerCase()}" onclick={start} data-testid="edit-note">✎</button>
    {/if}
    {#if editing}
      <button class="small" onclick={(e) => (e.stopPropagation(), finish())}>Done</button>
    {/if}
  </header>
  {#if editing}
    <textarea
      bind:this={textarea}
      bind:value={draft}
      {oninput}
      {onkeydown}
      onblur={finish}
      onclick={(e) => e.stopPropagation()}
      {placeholder}
      rows="3"
      data-testid="note-textarea"></textarea>
    <p class="hint">Markdown. Saves as you type. Esc or ⌘↵ to finish.</p>
  {:else if value.trim()}
    <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised with DOMPurify in renderMarkdown -->
    <div class="md">{@html html}</div>
  {:else if !readonly}
    <button class="empty" onclick={start}>{placeholder}</button>
  {/if}
</section>

<style>
  .note {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .note.dimmed {
    opacity: 0.5;
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 2rem;
  }
  .label {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    flex: 1;
  }
  .label.plain {
    font-size: 0.8rem;
    text-transform: none;
    letter-spacing: 0;
  }
  textarea {
    width: 100%;
    font: inherit;
    font-size: 0.95rem;
    padding: 0.5rem;
    border-radius: 8px;
    border: 1px solid var(--accent);
    background: var(--bg);
    color: var(--fg);
    resize: vertical;
    min-height: 5rem;
  }
  .hint {
    margin: 0;
    font-size: 0.75rem;
    color: var(--muted);
  }
  /* Notes are the main reading text of a row: comfortable size, line height and measure. */
  .md {
    font-size: 0.95rem;
    line-height: 1.6;
    max-width: 70ch;
    text-wrap: pretty;
  }
  .md :global(p) {
    margin: 0 0 0.5rem;
  }
  .md :global(:is(p, ul, ol):last-child) {
    margin-bottom: 0;
  }
  .md :global(:is(h1, h2, h3, h4)) {
    font-size: 1rem;
    margin: 0.25rem 0;
  }
  .md :global(a.wikilink) {
    color: var(--link);
    text-decoration: none;
    border-bottom: 1px dashed currentColor;
  }
  .md :global(ul),
  .md :global(ol) {
    margin: 0 0 0.5rem;
    padding-left: 1.25rem;
  }
  .empty {
    text-align: left;
    color: var(--muted);
    background: none;
    border: 1px dashed var(--border);
    border-radius: 8px;
    padding: 0.6rem;
    min-height: 44px;
    font: inherit;
    cursor: pointer;
  }
</style>
