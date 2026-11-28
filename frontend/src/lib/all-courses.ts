/** Every course in full (for search and backlinks). */
import { storage } from '../storage';
import type { Course } from '../core/types';

export async function loadAllCourses(): Promise<Course[]> {
  const list = await storage.listCourses();
  const courses = await Promise.all(list.map((c) => storage.getCourse(c.id)));
  return courses.filter((c): c is Course => !!c);
}
