import type { ColorMode, ThemeId } from '../storage';

export interface Theme {
  id: ThemeId;
  name: string;
  /** Accent in light mode and in dark mode (for the settings swatch). */
  accent: [light: string, dark: string];
  /** Board squares (light, dark) for the swatch; the CSS in app.css is the source of truth. */
  board: [light: string, dark: string];
}

export const THEMES: readonly Theme[] = [
  { id: 'classic', name: 'Classic', accent: ['#2f6f4f', '#5fae84'], board: ['#f0d9b5', '#b58863'] },
  { id: 'sage', name: 'Sage', accent: ['#2f6f4f', '#6dbb8f'], board: ['#e8e6df', '#8fa48f'] },
  { id: 'ocean', name: 'Ocean', accent: ['#2b5fa8', '#7aa7e6'], board: ['#dee3e6', '#8ca2ad'] },
  { id: 'clay', name: 'Clay', accent: ['#9a4a24', '#e3976a'], board: ['#efe4cf', '#b8916b'] },
];

/**
 * Mirror of the appearance prefs in localStorage, read by the inline script in index.html
 * before the first paint (prefs live in IndexedDB, which loads too late to avoid a flash).
 * The prefs store stays the source of truth.
 */
export const APPEARANCE_KEY = 'chessrep.appearance';

export function resolvedMode(mode: ColorMode): 'light' | 'dark' {
  if (mode !== 'system') return mode;
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Apply mode and theme to the document (data-mode / data-theme on <html>, theme-color meta). */
export function applyAppearance(mode: ColorMode, theme: ThemeId): void {
  const root = document.documentElement;
  if (mode === 'system') delete root.dataset.mode;
  else root.dataset.mode = mode;
  root.dataset.theme = theme;
  const t = THEMES.find((x) => x.id === theme) ?? THEMES[0]!;
  const dark = resolvedMode(mode) === 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#16181c' : t.accent[0]);
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ mode, theme }));
  } catch {
    // Private mode or storage disabled: the prefs store still applies it after load.
  }
}
