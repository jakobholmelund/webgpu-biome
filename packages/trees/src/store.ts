// What a page keeps between visits (IndexedDB): the variants grown and their boxes of light, and the palms'
// atlases, each under a key made of the version of what it makes (`TREES_VERSION`) and everything that went into it.
// A version that makes them differently keys everything afresh, and lets go of what an older one kept. Where IndexedDB cannot be had (a private
// window, Node), nothing is kept and everything is made again.

/**
 * The version of what this library makes, part of every key: package.json's version at the release that last
 * changed a byte of it (0.5.3 and 0.5.4 make every tree and atlas as 0.5.2 did, so what 0.5.2 kept is still taken).
 * Never newer than package.json's (test/store.test.ts).
 */
export const TREES_VERSION = "0.5.2";

const DB_NAME = "webgpu-trees";
const STORE = "made";

/** What is kept under a key: the key whole (a hash names it, so a collision is never taken for a hit) and the thing. */
interface Kept<T> {
  key: string;
  value: T;
}

let opened: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return (opened ??= new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      // (Another page opening a newer database: let it.)
      db.onversionchange = () => {
        db.close();
        opened = null;
      };
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  }));
}

/**
 * A key's name in the store: this version, what kind of thing, and a 128-bit hash of the key whole (cyrb128, as
 * eight hex digits four times). Plain arithmetic, so a page that is not a secure context (a phone on a dev
 * server's LAN address, without `crypto.subtle`) keys alike.
 */
export function storedName(kind: string, key: string): string {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < key.length; i++) {
    const k = key.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  const hex = (h: number) => (h >>> 0).toString(16).padStart(8, "0");
  return `${TREES_VERSION}|${kind}|${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}`;
}

/**
 * A key whole, as text: JSON, but a number JSON has no word for (NaN, ±Infinity) and a typed array written out, so
 * no two different things write alike.
 */
export function keyText(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => {
    if (typeof v === "number" && !Number.isFinite(v)) return `#${v}`;
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return { [v.constructor.name]: Array.from(v as unknown as ArrayLike<number>) };
    return v;
  });
}

/** What is kept under a key (`storedName` of `kind` and `key`), or undefined: none, another key's, or no store. */
export async function storedGet<T>(kind: string, key: string): Promise<T | undefined> {
  const db = await open();
  if (!db) return undefined;
  return new Promise<T | undefined>((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(storedName(kind, key));
      req.onsuccess = () => {
        const kept = req.result as Kept<T> | undefined;
        resolve(kept && kept.key === key ? kept.value : undefined);
      };
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** What is kept under each of `keys` (`[kind, key]`), in one look: undefined for each with none. */
export async function storedGetMany<T>(keys: readonly (readonly [string, string])[]): Promise<(T | undefined)[]> {
  const db = await open();
  if (!db || keys.length === 0) return keys.map(() => undefined);
  return new Promise<(T | undefined)[]>((resolve) => {
    const out: (T | undefined)[] = keys.map(() => undefined);
    try {
      const tx = db.transaction(STORE, "readonly");
      const store = tx.objectStore(STORE);
      keys.forEach(([kind, key], i) => {
        const req = store.get(storedName(kind, key));
        req.onsuccess = () => {
          const kept = req.result as Kept<T> | undefined;
          if (kept && kept.key === key) out[i] = kept.value;
        };
      });
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => resolve(out);
      tx.onabort = () => resolve(out);
    } catch {
      resolve(out);
    }
  });
}

/**
 * Keep `value` under a key. It is copied as this is called (IndexedDB clones it then), so its buffers may be
 * handed on (transferred) as soon as this returns. A store that is full or not there keeps nothing, silently.
 */
export function storedPut(kind: string, key: string, value: unknown, db: IDBDatabase): Promise<void> {
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ key, value } satisfies Kept<unknown>, storedName(kind, key));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** The store, opened (null where there is none): to put into it at once, before a value's buffers are handed on. */
export function storeDb(): Promise<IDBDatabase | null> {
  return open();
}

/** Let go of what an older (or newer) version of this library kept: run once a page, before keeping anything. */
let pruned: Promise<void> | null = null;
export function pruneStored(): Promise<void> {
  return (pruned ??= (async () => {
    const db = await open();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        const req = store.getAllKeys();
        req.onsuccess = () => {
          for (const k of req.result) if (typeof k !== "string" || !k.startsWith(`${TREES_VERSION}|`)) store.delete(k);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  })());
}

/**
 * Let go of everything the trees kept between visits (`createTreesAsync`'s `cache`): the next set made grows
 * everything again. Settles once it is gone (at once where nothing is kept).
 */
export async function clearStoredTrees(): Promise<void> {
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
