import { marked, type TokenizerAndRendererExtension } from 'marked';
import DOMPurify from 'dompurify';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** [[Title]] or [[Title|label]] → a link to the idea note (SPEC §3.6). */
const wikilink: TokenizerAndRendererExtension = {
  name: 'wikilink',
  level: 'inline',
  start: (src) => src.indexOf('[['),
  tokenizer(src) {
    const m = /^\[\[([^\][|]+)(?:\|([^\][]+))?\]\]/.exec(src);
    if (!m) return undefined;
    return { type: 'wikilink', raw: m[0], title: m[1]!.trim(), label: (m[2] ?? m[1]!).trim() };
  },
  renderer(token) {
    const t = token as unknown as { title: string; label: string };
    return `<a class="wikilink" href="#/idea/${encodeURIComponent(t.title)}">${escapeHtml(t.label)}</a>`;
  },
};

marked.use({ gfm: true, breaks: true, extensions: [wikilink] });

/** Render Markdown (with [[wikilinks]]) to sanitised HTML. */
export function renderMarkdown(text: string): string {
  const html = marked.parse(text, { async: false });
  return DOMPurify.sanitize(html);
}
