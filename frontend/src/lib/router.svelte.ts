/**
 * Tiny hash router. Routes:
 *   #/                          library
 *   #/course/<id>               course page at the root
 *   #/course/<id>/<uci>.<uci>   course page with the anchor after those moves
 *   #/games                     your games: accounts and the repertoire report
 *   #/train/<id>/<uci>.<uci>    move trainer for the course (or the subtree after those moves)
 *   #/ideas, #/idea/<title>     idea notes ([[wikilinks]] point here)
 *   #/search/<query>            search across all notes, tags and ideas
 */
export type Route =
  | { name: 'library' }
  | { name: 'games' }
  | { name: 'course'; id: string; path: string[] }
  | { name: 'train'; id: string; path: string[] }
  | { name: 'ideas' }
  | { name: 'idea'; title: string }
  | { name: 'search'; query: string };

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'games') return { name: 'games' };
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
export const ideaHref = (title: string) => `#/idea/${encodeURIComponent(title)}`;
export const searchHref = (query = '') => `#/search/${encodeURIComponent(query)}`;
export const trainHref = (id: string, path: readonly string[] = []) =>
  `#/train/${encodeURIComponent(id)}${path.length ? '/' + path.join('.') : ''}`;
export const courseHref = (id: string, path: readonly string[] = []) =>
  `#/course/${encodeURIComponent(id)}${path.length ? '/' + path.join('.') : ''}`;
