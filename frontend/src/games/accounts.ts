/** Account bookkeeping around the Lichess login. */
import { newId } from '../core/course';
import type { GameAccount } from '../core/games';
import { storage } from '../storage';
import { toasts } from '../lib/toast.svelte';
import { completeLichessLogin } from './lichess-auth';
import { gameSync } from './sync.svelte';
import { myGames } from './my-games.svelte';
import { router, settingsHref } from '../lib/router.svelte';

/** Finish a Lichess login after the redirect: store the token on the account (adding it if new) and sync. */
export async function finishLichessLogin(): Promise<void> {
  const r = await completeLichessLogin();
  if (!r) return;
  router.go(settingsHref('accounts'), true);
  if ('error' in r) {
    toasts.error(r.error);
    return;
  }
  const all = await storage.listAccounts();
  let acc = all.find((a) => a.site === 'lichess' && a.username.toLowerCase() === r.username.toLowerCase());
  acc = acc
    ? { ...acc, username: r.username, token: r.token }
    : {
        id: newId(),
        site: 'lichess',
        username: r.username,
        token: r.token,
        addedAt: new Date().toISOString(),
        gameCount: 0,
      };
  await storage.putAccount(acc as GameAccount);
  myGames.invalidate();
  toasts.show(`Logged in to Lichess as ${r.username}; downloading your games faster now.`);
  void gameSync.sync(acc as GameAccount);
}
