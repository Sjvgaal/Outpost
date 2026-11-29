/** Your downloaded games, cached per colour and filtered by the "My games" preferences. */
import type { GameRecord } from '../core/games';
import type { Side } from '../core/types';
import { storage, sync } from '../storage';

class MyGames {
  /** Bumped when games are added or removed, so analyses recompute. */
  version = $state(0);
  private cache = new Map<Side, Promise<GameRecord[]>>();

  games(color: Side): Promise<GameRecord[]> {
    let p = this.cache.get(color);
    if (!p) this.cache.set(color, (p = storage.listGames(color)));
    return p;
  }

  invalidate(): void {
    this.cache.clear();
    this.version++;
  }
}

export const myGames = new MyGames();
// Games pulled from the server (or removed on another device).
sync.onGames(() => myGames.invalidate());
