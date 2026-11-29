<script lang="ts">
  import Icon from './Icon.svelte';
  import TagChips from './TagChips.svelte';

  interface Props {
    tags: string[];
    onchange?: (tags: string[]) => void;
    /** dots: a coloured dot per tag. icons: only "main line" and "critical" as icons, the rest counted. */
    variant?: 'dots' | 'icons';
    readonly?: boolean;
  }
  let { tags, onchange, variant = 'dots', readonly = false }: Props = $props();

  let open = $state(false);
  let root: HTMLDivElement | undefined = $state();

  const COLORS: Record<string, string> = {
    'main line': 'var(--tag-main)',
    critical: 'var(--tag-critical)',
    sideline: 'var(--tag-sideline)',
    trap: 'var(--tag-trap)',
    review: 'var(--tag-review)',
  };
  const color = (t: string) => COLORS[t] ?? 'var(--tag-custom)';

  const marks = $derived(tags.filter((t) => t === 'main line' || t === 'critical'));
  const others = $derived(tags.length - marks.length);
  const label = $derived(tags.length ? `Tags: ${tags.join(', ')}` : 'Add a tag');

  $effect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (root && !root.contains(e.target as Node)) open = false;
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (open = false);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', esc);
    };
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="tag-menu" bind:this={root} onclick={(e) => e.stopPropagation()}>
  {#if variant === 'icons'}
    {#each marks as t (t)}
      <span class="mark" style:color={color(t)} title={t} role="img" aria-label={t} data-testid="tag-mark">
        <Icon name={t === 'main line' ? 'star' : 'critical'} size={15} />
      </span>
    {/each}
  {/if}
  <button
    class="trigger"
    class:text={variant === 'icons'}
    aria-label={label}
    aria-expanded={open}
    title={label}
    disabled={readonly}
    onclick={() => (open = !open)}
    data-testid="tag-menu"
  >
    {#if variant === 'dots'}
      {#if tags.length}
        {#each tags.slice(0, 5) as t (t)}<span class="dot" style:background={color(t)}></span>{/each}
      {:else}
        <Icon name="tag" size={15} />
      {/if}
    {:else}
      <Icon name="tag" size={14} />
      {others > 0 ? `+${others}` : tags.length ? '' : 'Tag'}
    {/if}
  </button>
  {#if open}
    <div class="popover" role="dialog" aria-label="Tags" data-testid="tag-popover">
      <TagChips {tags} {onchange} />
    </div>
  {/if}
</div>

<style>
  .tag-menu {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.1rem;
    cursor: default;
  }
  .trigger {
    min-height: 36px;
    min-width: 36px;
    padding: 0 0.5rem;
    gap: 0.3rem;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--muted);
    font-size: 0.8rem;
    font-weight: 600;
  }
  .trigger[aria-expanded='true'] {
    background: var(--subtle);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .mark {
    display: inline-flex;
    width: 24px;
    height: 24px;
    align-items: center;
    justify-content: center;
  }
  .popover {
    position: absolute;
    top: calc(100% + 0.3rem);
    left: 0;
    z-index: 20;
    width: max-content;
    max-width: min(22rem, 80vw);
    padding: 0.6rem;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
  }
</style>
