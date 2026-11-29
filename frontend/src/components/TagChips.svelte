<script lang="ts">
  import { DEFAULT_TAGS } from '../core/types';

  interface Props {
    tags: string[];
    readonly?: boolean;
    onchange?: (tags: string[]) => void;
  }
  let { tags, readonly = false, onchange }: Props = $props();
  let adding = $state(false);
  let custom = $state('');

  const shown = $derived(
    readonly ? tags : [...DEFAULT_TAGS, ...tags.filter((t) => !(DEFAULT_TAGS as readonly string[]).includes(t))],
  );

  function toggle(e: Event, tag: string) {
    e.stopPropagation();
    onchange?.(tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag]);
  }

  function addCustom() {
    const t = custom.trim();
    if (t && !tags.includes(t)) onchange?.([...tags, t]);
    custom = '';
    adding = false;
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="chips" onclick={(e) => e.stopPropagation()}>
  {#each shown as tag (tag)}
    {#if readonly}
      <span class="chip on" data-tag={tag}>{tag}</span>
    {:else}
      <button
        class="chip"
        class:on={tags.includes(tag)}
        data-tag={tag}
        aria-pressed={tags.includes(tag)}
        onclick={(e) => toggle(e, tag)}
      >
        {tag}
      </button>
    {/if}
  {/each}
  {#if !readonly}
    {#if adding}
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="chip-input"
        bind:value={custom}
        placeholder="tag"
        onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addCustom())}
        onblur={addCustom}
        autofocus
      />
    {:else}
      <button class="chip add" aria-label="Add custom tag" onclick={(e) => (e.stopPropagation(), (adding = true))}>
        +
      </button>
    {/if}
  {/if}
</div>

<style>
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .chip {
    font: inherit;
    font-size: 0.8rem;
    border-radius: 999px;
    padding: 0.25rem 0.7rem;
    min-height: 32px;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }
  .chip.on {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
  span.chip {
    cursor: default;
    min-height: auto;
  }
  .chip.add {
    min-width: 32px;
  }
  .chip-input {
    font: inherit;
    font-size: 0.8rem;
    border-radius: 999px;
    padding: 0.25rem 0.7rem;
    border: 1px solid var(--accent);
    background: var(--bg);
    color: var(--fg);
    width: 8rem;
  }
</style>
