/**
 * `.chessrep.json` course files (SPEC §4.2): human-readable and stable in git
 * diffs (object keys sorted, edges sorted by book order, 2-space indent).
 */
import { positionFromKey, positionKey } from './fen-key';
import { moveFromUci, playLegal } from './moves';
import { DEFAULT_COURSE_SETTINGS, rootLine } from './course';
import type { Analysis, Course, Edge, PositionData } from './types';

export const COURSE_FILE_EXTENSION = '.chessrep.json';

export class CourseFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CourseFileError';
  }
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = sortKeysDeep(v);
    }
    return out;
  }
  return value;
}

/** Canonical form: edges sorted by order, positions without content dropped. */
export function canonicalCourse(course: Course): Course {
  const edges: Record<string, Edge[]> = {};
  for (const [k, list] of Object.entries(course.edges)) {
    if (list.length) edges[k] = [...list].sort((a, b) => a.order - b.order);
  }
  const positions: Record<string, PositionData> = {};
  for (const [k, p] of Object.entries(course.positions)) {
    if (p.note.trim() || p.tags.length) positions[k] = p;
  }
  return { ...course, edges, positions };
}

export function serializeCourse(course: Course): string {
  return JSON.stringify(sortKeysDeep(canonicalCourse(course)), null, 2) + '\n';
}

export function courseFileName(course: Course): string {
  const slug = course.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return (slug || 'course') + COURSE_FILE_EXTENSION;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const strArr = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

function fail(msg: string): never {
  throw new CourseFileError(msg);
}

/**
 * Parse and validate a course file. Every edge is checked to be a legal move
 * leading to its `to` key, so a corrupted file is rejected instead of loaded.
 */
export function parseCourseFile(text: string): Course {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    fail(`Not valid JSON: ${(e as Error).message}`);
  }
  if (!isObj(raw) || raw.format !== 'chessrep') fail('Not a chessrep course file');
  if (raw.version !== 1) fail(`Unsupported course file version: ${String(raw.version)}`);
  if (!isStr(raw.id) || !raw.id) fail('Missing id');
  if (!isStr(raw.title)) fail('Missing title');
  if (raw.side !== 'white' && raw.side !== 'black') fail('side must be "white" or "black"');
  if (!strArr(raw.rootMoves ?? [])) fail('rootMoves must be an array of SAN moves');
  if (raw.rootFen !== undefined && !isStr(raw.rootFen)) fail('rootFen must be a FEN string');

  const settings = isObj(raw.settings) ? raw.settings : {};
  const course: Course = {
    format: 'chessrep',
    version: 1,
    id: raw.id,
    title: raw.title,
    side: raw.side,
    rootMoves: (raw.rootMoves as string[] | undefined) ?? [],
    cover: parseCover(raw.cover),
    settings: {
      explorerDb:
        settings.explorerDb === 'masters'
          ? 'masters'
          : settings.explorerDb === 'lichess'
            ? 'lichess'
            : DEFAULT_COURSE_SETTINGS.explorerDb,
      ratings:
        Array.isArray(settings.ratings) && settings.ratings.every((r) => typeof r === 'number')
          ? (settings.ratings as number[])
          : [...DEFAULT_COURSE_SETTINGS.ratings],
      speeds: strArr(settings.speeds) ? settings.speeds : [...DEFAULT_COURSE_SETTINGS.speeds],
    },
    positions: {},
    edges: {},
    analyses: [],
    createdAt: isStr(raw.createdAt) ? raw.createdAt : new Date(0).toISOString(),
    updatedAt: isStr(raw.updatedAt) ? raw.updatedAt : new Date(0).toISOString(),
  };
  if (isStr(raw.rootFen)) course.rootFen = raw.rootFen;

  try {
    rootLine(course);
  } catch (e) {
    fail(`Invalid root: ${(e as Error).message}`);
  }

  if (raw.positions !== undefined && !isObj(raw.positions)) fail('positions must be an object');
  for (const [key, p] of Object.entries(raw.positions ?? {})) {
    checkKey(key);
    if (!isObj(p)) fail(`Position ${key} must be an object`);
    course.positions[key] = {
      note: isStr(p.note) ? p.note : '',
      tags: strArr(p.tags) ? p.tags : [],
      updatedAt: isStr(p.updatedAt) ? p.updatedAt : course.updatedAt,
    };
  }

  if (raw.edges !== undefined && !isObj(raw.edges)) fail('edges must be an object');
  for (const [from, list] of Object.entries(raw.edges ?? {})) {
    checkKey(from);
    if (!Array.isArray(list)) fail(`edges[${from}] must be an array`);
    const pos = positionFromKey(from);
    const edges: Edge[] = list.map((e, i) => {
      if (!isObj(e) || !isStr(e.uci)) fail(`edges[${from}][${i}] needs a uci move`);
      const move = moveFromUci(pos, e.uci);
      if (!move) fail(`Illegal move ${e.uci} from ${from}`);
      const { played } = playLegal(pos, move);
      if (isStr(e.to) && e.to !== played.to)
        fail(`Edge ${e.uci} from ${from} points to ${e.to}, expected ${played.to}`);
      return {
        uci: played.uci,
        san: played.san,
        to: played.to,
        note: isStr(e.note) ? e.note : '',
        tags: strArr(e.tags) ? e.tags : [],
        main: e.main === true,
        order: typeof e.order === 'number' ? e.order : i,
      };
    });
    if (new Set(edges.map((e) => e.uci)).size !== edges.length) fail(`Duplicate moves from ${from}`);
    if (edges.length && !edges.some((e) => e.main)) [...edges].sort((a, b) => a.order - b.order)[0]!.main = true;
    if (edges.filter((e) => e.main).length > 1) fail(`More than one main move from ${from}`);
    if (edges.length) course.edges[from] = edges;
  }

  if (raw.analyses !== undefined && !Array.isArray(raw.analyses)) fail('analyses must be an array');
  for (const a of (raw.analyses as unknown[] | undefined) ?? []) {
    if (!isObj(a) || !isStr(a.id) || !isStr(a.fromKey) || !isStr(a.pgn)) fail('Invalid analysis entry');
    checkKey(a.fromKey);
    const analysis: Analysis = {
      id: a.id,
      fromKey: a.fromKey,
      title: isStr(a.title) ? a.title : '',
      pgn: a.pgn,
      createdAt: isStr(a.createdAt) ? a.createdAt : course.createdAt,
      updatedAt: isStr(a.updatedAt) ? a.updatedAt : course.updatedAt,
    };
    course.analyses.push(analysis);
  }
  return course;
}

function checkKey(key: string): void {
  let normal: string;
  try {
    normal = positionKey(positionFromKey(key));
  } catch {
    fail(`Invalid position key: ${key}`);
  }
  if (normal !== key) fail(`Position key is not normalised: "${key}" (expected "${normal}")`);
}

function parseCover(v: unknown): Course['cover'] {
  if (isObj(v) && v.type === 'image' && isStr(v.dataUrl) && v.dataUrl.startsWith('data:image/')) {
    return { type: 'image', dataUrl: v.dataUrl };
  }
  return null;
}
