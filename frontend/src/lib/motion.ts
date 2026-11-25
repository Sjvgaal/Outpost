/** Animation timing that respects prefers-reduced-motion. */
const query = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;

export function reducedMotion(): boolean {
  return !!query?.matches;
}

/** A duration in ms, or 0 when the user prefers reduced motion. */
export function ms(duration: number): number {
  return reducedMotion() ? 0 : duration;
}
