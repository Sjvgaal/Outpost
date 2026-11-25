import { LocalStorageAdapter } from './local';
import type { Storage } from './storage';

export * from './storage';

/** The active adapter. Phase 3 switches this to the ServerAdapter when a backend is configured. */
export const storage: Storage = new LocalStorageAdapter();
