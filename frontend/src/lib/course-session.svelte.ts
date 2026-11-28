/**
 * An open course. The course object stays a plain object (no deep proxy, so
 * core functions and structuredClone work on it directly); `rev` is bumped
 * after every change so derived values recompute. Saves are debounced.
 *
 * With a backend, a newer version can arrive from another device while the
 * course is open: `receive` adopts it and replays this page's unsaved edits
 * on top (the same last-write-wins merge the server uses).
 */
import { cloneCourse, reachableKeys } from '../core/course';
import { applyOps, diffCourse } from '../core/sync-ops';
import type { Course } from '../core/types';
import { saveCourse, sync } from '../storage';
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
  /** What was last written (or received): unsaved edits are the diff from here. */
  private lastSaved: Course;
  private unwatch: () => void;

  constructor(course: Course) {
    this.course = course;
    this.lastSaved = cloneCourse(course);
    this.unwatch = sync.watch(course.id, { replace: (c) => this.receive(c) });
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

  /** A newer version from the sync engine: keep this page's unsaved edits on top of it. */
  receive(remote: Course): void {
    const unsaved = diffCourse(this.lastSaved, this.course, Date.now());
    const next = cloneCourse(remote);
    if (unsaved.length) {
      applyOps(next, unsaved);
      next.updatedAt = this.course.updatedAt;
    }
    this.course = next;
    this.lastSaved = cloneCourse(remote);
    this.rev++;
  }

  private changed(): void {
    this.rev++;
    this.saving = 'pending';
    sync.markDirty(this.course.id);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY);
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.saving !== 'pending') return;
    const rev = this.rev;
    try {
      await saveCourse(
        this.course.id,
        () => this.course,
        (written) => (this.lastSaved = written),
      );
      // Edits made while saving keep the session pending (their own timer saves them).
      if (this.rev === rev) this.saving = 'saved';
    } catch (e) {
      this.saving = 'error';
      toasts.error(`Could not save: ${(e as Error).message}`);
    }
  }

  /** Stop listening for remote updates (the page closed). */
  close(): void {
    this.unwatch();
  }
}
