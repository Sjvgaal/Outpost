<script lang="ts">
  import { prefs } from '../lib/prefs.svelte';
  import { THEMES } from '../lib/theme';
  import type { ColorMode, RowLayout } from '../storage';

  interface Props {
    /** Show the course page row layout choice. */
    rowLayout?: boolean;
  }
  let { rowLayout = true }: Props = $props();

  const MODES: { id: ColorMode; label: string }[] = [
    { id: 'system', label: 'System' },
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
  ];
  const LAYOUTS: { id: RowLayout; label: string; hint: string }[] = [
    { id: 'rail', label: 'Side rail', hint: 'Board · notes · stats and actions on the right' },
    { id: 'column', label: 'Under the board', hint: 'Stats under the board, notes get the full width' },
  ];
</script>

<div class="appearance" data-testid="appearance">
  <fieldset>
    <legend>Mode</legend>
    <div class="segmented">
      {#each MODES as m (m.id)}
        <button
          class:on={prefs.value.colorMode === m.id}
          aria-pressed={prefs.value.colorMode === m.id}
          onclick={() => prefs.set('colorMode', m.id)}
          data-testid="mode-{m.id}"
        >
          {m.label}
        </button>
      {/each}
    </div>
  </fieldset>

  <fieldset>
    <legend>Theme</legend>
    <div class="themes">
      {#each THEMES as t (t.id)}
        <button
          class="theme"
          class:on={prefs.value.theme === t.id}
          aria-pressed={prefs.value.theme === t.id}
          onclick={() => prefs.set('theme', t.id)}
          data-testid="theme-{t.id}"
        >
          <span
            class="swatch"
            aria-hidden="true"
            style:--l={t.board[0]}
            style:--d={t.board[1]}
            style:--a={t.accent[0]}
            style:--a-dark={t.accent[1]}
          ></span>
          {t.name}
        </button>
      {/each}
    </div>
  </fieldset>

  {#if rowLayout}
    <fieldset>
      <legend>Row layout</legend>
      <div class="segmented">
        {#each LAYOUTS as l (l.id)}
          <button
            class:on={prefs.value.rowLayout === l.id}
            aria-pressed={prefs.value.rowLayout === l.id}
            title={l.hint}
            onclick={() => prefs.set('rowLayout', l.id)}
            data-testid="layout-{l.id}"
          >
            {l.label}
          </button>
        {/each}
      </div>
    </fieldset>
  {/if}
</div>

<style>
  .appearance {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    min-width: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 0.35rem;
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .segmented {
    display: flex;
    padding: 3px;
    gap: 3px;
    border-radius: 10px;
    background: var(--subtle);
  }
  .segmented button {
    flex: 1;
    min-height: 38px;
    padding: 0 0.5rem;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .segmented button.on {
    background: var(--card);
    color: var(--fg);
    font-weight: 600;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
  }
  .themes {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.35rem;
  }
  .theme {
    justify-content: flex-start;
    gap: 0.55rem;
    min-height: 44px;
    padding: 0 0.55rem;
    font-size: 0.85rem;
  }
  .theme.on {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
    font-weight: 600;
  }
  /* A 2×2 board corner with the theme's accent as a dot. */
  .swatch {
    position: relative;
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    border-radius: 5px;
    background: conic-gradient(var(--d) 0 25%, var(--l) 0 50%, var(--d) 0 75%, var(--l) 0) 0 0 / 100% 100%;
  }
  .swatch::after {
    content: '';
    position: absolute;
    right: -3px;
    bottom: -3px;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: var(--a);
    border: 2px solid var(--card);
  }
  :global(:root[data-mode='dark']) .swatch::after {
    background: var(--a-dark);
  }
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-mode='light'])) .swatch::after {
      background: var(--a-dark);
    }
  }
</style>
