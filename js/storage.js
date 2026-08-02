/* Persistence for recorded pads.
 *
 * Recordings are stored as the original encoded blob (not the decoded buffer) so
 * they survive a reload — a child's recording of their own voice is exactly the
 * thing they want to hear again tomorrow.
 *
 * Audio never leaves the device: this file is the only place recordings are
 * written, and it writes to IndexedDB on the local origin. There is no network
 * code anywhere in this app.
 *
 * Every method degrades to a no-op if IndexedDB is unavailable (private-mode
 * Safari, blocked storage) so the app still works, just without persistence.
 */

const DB_NAME = 'loop-pad';
const DB_VERSION = 1;
const STORE = 'pads';
const SETTINGS_KEY = 'loop-pad:settings';

const PadStore = {
  _db: null,
  _failed: false,

  _open() {
    if (this._failed || !('indexedDB' in window)) return Promise.resolve(null);
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve) => {
      let req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch {
        this._failed = true;
        resolve(null);
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        this._db = req.result;
        resolve(this._db);
      };
      req.onerror = () => {
        this._failed = true;
        resolve(null);
      };
    });
  },

  _tx(mode, run) {
    return this._open().then(
      (db) =>
        new Promise((resolve) => {
          if (!db) {
            resolve(null);
            return;
          }
          let tx;
          try {
            tx = db.transaction(STORE, mode);
          } catch {
            resolve(null);
            return;
          }
          const req = run(tx.objectStore(STORE));
          tx.onabort = tx.onerror = () => resolve(null);
          if (req) req.onsuccess = () => resolve(req.result);
          else tx.oncomplete = () => resolve(null);
        })
    );
  },

  savePad(padId, blob) {
    return this._tx('readwrite', (store) => store.put(blob, String(padId)));
  },

  getPad(padId) {
    return this._tx('readonly', (store) => store.get(String(padId)));
  },

  removePad(padId) {
    return this._tx('readwrite', (store) => store.delete(String(padId)));
  },

  clearAll() {
    return this._tx('readwrite', (store) => store.clear());
  },

  /* Returns a Map of padId (number) -> Blob. */
  async loadAll() {
    const out = new Map();
    const db = await this._open();
    if (!db) return out;
    const keys = await this._tx('readonly', (store) => store.getAllKeys());
    if (!keys || !keys.length) return out;
    const blobs = await this._tx('readonly', (store) => store.getAll());
    if (!blobs) return out;
    keys.forEach((key, i) => {
      const id = Number(key);
      if (Number.isInteger(id) && blobs[i]) out.set(id, blobs[i]);
    });
    return out;
  },

  /* Settings are small and synchronous — localStorage is a better fit. */
  loadSettings(defaults) {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...defaults, ...JSON.parse(raw) } : { ...defaults };
    } catch {
      return { ...defaults };
    }
  },

  saveSettings(settings) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage full or blocked — settings just won't persist */
    }
  },
};
