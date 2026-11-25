import { DEFAULT_PREFS, storage, type Prefs } from '../storage';

class PrefsStore {
  value = $state<Prefs>({ ...DEFAULT_PREFS });

  async load(): Promise<void> {
    this.value = await storage.getPrefs();
  }

  set<K extends keyof Prefs>(key: K, v: Prefs[K]): void {
    this.value = { ...this.value, [key]: v };
    void storage.setPrefs($state.snapshot(this.value));
  }
}

export const prefs = new PrefsStore();
