/**
 * An open course. The course object stays a plain object (no deep proxy, so
 * core functions and structuredClone work on it directly); `rev` is bumped
 * after every change so derived values recompute. Saves are debounced.
 */
import { cloneCourse, reachableKeys } from '../core/course';
import type { Course } from '../core/types';
import { storage } from '../storage';
import { toasts } from './toast.svelte';

const SAVE_DELAY = 400;

export class CourseSession {
  course: Course;
  rev = $state(0);
  /** Positions in the book; recomputed when the course changes. */
  book = $derived.by(() => {
    void this.rev;
    return reachableKeys(this.course);
  });
  saving = $state<'saved' | 'pending' | 'error'>('saved');
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(course: Course) {
    this.course = course;
  }

  /** Apply a change; returns whatever `fn` returns. */
  mutate<T>(fn: (course: Course) => T): T {
    const result = fn(this.course);
    this.changed();
    return result;
  }

  /** Apply a change with an undo toast that restores the previous state. */
  mutateWithUndo<T>(message: string, fn: (course: Course) => T): T {
    const before = cloneCourse(this.course);
    const result = this.mutate(fn);
    toasts.show(message, { action: { label: 'Undo', run: () => this.replace(before) } });
    return result;
  }

  replace(course: Course): void {
    this.course = course;
    this.changed();
  }

  private changed(): void {
    this.rev++;
    this.saving = 'pending';
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY);
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.saving !== 'pending') return;
    try {
      await storage.putCourse(this.course);
      this.saving = 'saved';
    } catch (e) {
      this.saving = 'error';
      toasts.error(`Could not save: ${(e as Error).message}`);
    }
  }
}
