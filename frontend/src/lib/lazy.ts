/** Svelte action: calls `onVisible` once the element is near the viewport. */
export function lazy(node: HTMLElement, onVisible: () => void) {
  if (typeof IntersectionObserver === 'undefined') {
    onVisible();
    return {};
  }
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        onVisible();
      }
    },
    { rootMargin: '300px' },
  );
  io.observe(node);
  return { destroy: () => io.disconnect() };
}
