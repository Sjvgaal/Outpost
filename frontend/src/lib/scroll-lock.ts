/** Counted page-scroll lock: the page scrolls again only when every lock is released. */
let locks = 0;

export function lockScroll(): () => void {
  locks++;
  document.body.style.overflow = 'hidden';
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks = Math.max(0, locks - 1);
    if (locks === 0) document.body.style.overflow = '';
  };
}
