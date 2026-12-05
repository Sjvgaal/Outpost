/**
 * Tiny hash router. Routes:
 *   #/                          library
 *   #/course/<id>               course page at the root
 *   #/course/<id>/<uci>.<uci>   course page with the anchor after those moves
 *   #/games                     your games: accounts and the repertoire report
 *   #/train/<id>/<uci>.<uci>    move trainer for the course (or the subtree after those moves)
 *   #/ideas, #/idea/<title>     idea notes ([[wikilinks]] point here)
 *   #/search/<query>            search across all notes, tags and ideas
 *   #/settings, #/settings/<section>  all settings (sections: appearance, course, engine, accounts, account)
 *   #/analysis                              free analysis board
 *   #/tree                                  opening tree (last source)
 *   #/tree/me/<color>/<uci>.<uci>           your games as White or Black
 *   #/tree/course/<id>/<uci>.<uci>          a course with your games (moves from the course root)
 *   #/tree/player/<accountId>/<color>/…     a scouted player's games
 */
export type Route =
  | { name: 'library' }
  | { name: 'games' }
  | { name: 'course'; id: string; path: string[] }
  | { name: 'train'; id: string; path: string[] }
  | { name: 'ideas' }
  | { name: 'idea'; title: string }
  | { name: 'search'; query: string }
  | { name: 'settings'; section: string }
  | { name: 'analysis' }
  | { name: 'tree'; source?: TreeSource; color: 'white' | 'black'; path: string[] };

/** What an opening tree shows: your games, a course (with your games), or a scouted player. */
export type TreeSource = { kind: 'me' } | { kind: 'course'; id: string } | { kind: 'player'; id: string };

function parseTree(parts: string[]): Route {
  const color = (c: string | undefined): 'white' | 'black' => (c === 'black' ? 'black' : 'white');
  const path = (p: string | undefined) => (p ? p.split('.') : []);
  if (parts[1] === 'me') return { name: 'tree', source: { kind: 'me' }, color: color(parts[2]), path: path(parts[3]) };
  if (parts[1] === 'course' && parts[2])
    return {
      name: 'tree',
      source: { kind: 'course', id: decodeURIComponent(parts[2]) },
      color: 'white', // the course's side decides
      path: path(parts[3]),
    };
  if (parts[1] === 'player' && parts[2])
    return {
      name: 'tree',
      source: { kind: 'player', id: decodeURIComponent(parts[2]) },
      color: color(parts[3]),
      path: path(parts[4]),
    };
  return { name: 'tree', color: 'white', path: [] };
}

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'games') return { name: 'games' };
  if (parts[0] === 'settings') return { name: 'settings', section: parts[1] ?? '' };
  if (parts[0] === 'tree') return parseTree(parts);
  if (parts[0] === 'analysis') return { name: 'analysis' };
  if (parts[0] === 'ideas') return { name: 'ideas' };
  if (parts[0] === 'idea' && parts[1]) return { name: 'idea', title: decodeURIComponent(parts.slice(1).join('/')) };
  if (parts[0] === 'search') return { name: 'search', query: decodeURIComponent(parts.slice(1).join('/')) };
  if (parts[0] === 'train' && parts[1]) {
    return { name: 'train', id: decodeURIComponent(parts[1]), path: parts[2] ? parts[2].split('.') : [] };
  }
  if (parts[0] === 'course' && parts[1]) {
    return { name: 'course', id: decodeURIComponent(parts[1]), path: parts[2] ? parts[2].split('.') : [] };
  }
  return { name: 'library' };
}

class Router {
  route = $state<Route>(parse(typeof location !== 'undefined' ? location.hash : ''));

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', () => (this.route = parse(location.hash)));
    }
  }

  go(hash: string, replace = false): void {
    if (replace) {
      history.replaceState(null, '', hash);
      this.route = parse(hash);
    } else location.hash = hash;
  }
}

export const router = new Router();

export const libraryHref = () => '#/';
export const gamesHref = () => '#/games';
export const ideasHref = () => '#/ideas';
export const analysisHref = () => '#/analysis';
export const settingsHref = (section = '') => `#/settings${section ? `/${section}` : ''}`;
/** Opening tree: with no source, the last one used. */
export function treeHref(
  source?: TreeSource,
  color: 'white' | 'black' = 'white',
  path: readonly string[] = [],
): string {
  const p = path.length ? `/${path.join('.')}` : '';
  if (!source) return '#/tree';
  if (source.kind === 'me') return `#/tree/me/${color}${p}`;
  if (source.kind === 'course') return `#/tree/course/${encodeURIComponent(source.id)}${p}`;
  return `#/tree/player/${encodeURIComponent(source.id)}/${color}${p}`;
}
export const ideaHref = (title: string) => `#/idea/${encodeURIComponent(title)}`;
export const searchHref = (query = '') => `#/search/${encodeURIComponent(query)}`;
export const trainHref = (id: string, path: readonly string[] = []) =>
  `#/train/${encodeURIComponent(id)}${path.length ? '/' + path.join('.') : ''}`;
export const courseHref = (id: string, path: readonly string[] = []) =>
  `#/course/${encodeURIComponent(id)}${path.length ? '/' + path.join('.') : ''}`;
