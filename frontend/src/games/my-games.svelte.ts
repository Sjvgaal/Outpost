/**
 * Your downloaded games, cached per colour. Scouted players' games (opening tree) are never
 * part of them; get those with `accountGames`.
 */
import type { GameAccount, GameRecord } from '../core/games';
import type { Side } from '../core/types';
import { storage, sync } from '../storage';

class MyGames {
  /** Bumped when games are added or removed, so analyses recompute. */
  version = $state(0);
  private cache = new Map<Side, Promise<GameRecord[]>>();
  private accountList: Promise<GameAccount[]> | undefined;

  private perAccount = new Map<string, Promise<GameRecord[]>>();

  games(color: Side): Promise<GameRecord[]> {
    let p = this.cache.get(color);
    if (!p) {
      p = Promise.all([storage.listGames(color), this.accounts()]).then(([games, accounts]) => {
        const scouts = new Set(accounts.filter((a) => a.scout).map((a) => a.id));
        return scouts.size ? games.filter((g) => !scouts.has(g.accountId)) : games;
      });
      this.cache.set(color, p);
    }
    return p;
  }

  /** The games of one account (a scouted player). */
  accountGames(accountId: string): Promise<GameRecord[]> {
    let p = this.perAccount.get(accountId);
    if (!p) this.perAccount.set(accountId, (p = storage.listAccountGames(accountId)));
    return p;
  }

  /** Games of both colours. */
  async all(): Promise<GameRecord[]> {
    const [white, black] = await Promise.all([this.games('white'), this.games('black')]);
    return [...white, ...black];
  }

  /** Your game accounts (to tell over-the-board games from online ones). */
  accounts(): Promise<GameAccount[]> {
    return (this.accountList ??= storage.listAccounts());
  }

  invalidate(): void {
    this.cache.clear();
    this.perAccount.clear();
    this.accountList = undefined;
    this.version++;
  }
}

export const myGames = new MyGames();
// Games pulled from the server (or removed on another device).
sync.onGames(() => myGames.invalidate());
