// Envoltorio mínimo de IndexedDB con promesas. Sin dependencias.
// Si IndexedDB no existe (jsdom, modo privado), hasIndexedDb() es false
// y quien llama decide el respaldo (localStorage).

export function hasIndexedDb(): boolean {
  try { return typeof indexedDB !== 'undefined' && !!indexedDB; } catch { return false; }
}

export interface IdbStoreSpec { name: string; keyPath: string; }

const cache = new Map<string, Promise<IDBDatabase>>();

export function openIdb(name: string, version: number, stores: IdbStoreSpec[]): Promise<IDBDatabase> {
  const key = `${name}:${version}`;
  let p = cache.get(key);
  if (!p) {
    p = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of stores)
          if (!db.objectStoreNames.contains(s.name)) db.createObjectStore(s.name, { keyPath: s.keyPath });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB.'));
      req.onblocked = () => reject(new Error('IndexedDB está bloqueada por otra pestaña.'));
    });
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Error de IndexedDB.'));
  });
}

function writeTx(db: IDBDatabase, store: string, run: (s: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    run(t.objectStore(store));
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error ?? new Error('Error de IndexedDB.'));
    t.onabort = () => reject(t.error ?? new Error('Escritura de IndexedDB abortada.'));
  });
}

export function idbGetAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return request(db.transaction(store, 'readonly').objectStore(store).getAll() as IDBRequest<T[]>);
}

export function idbGet<T>(db: IDBDatabase, store: string, key: IDBValidKey): Promise<T | undefined> {
  return request(db.transaction(store, 'readonly').objectStore(store).get(key) as IDBRequest<T | undefined>);
}

export function idbPutMany<T>(db: IDBDatabase, store: string, items: T[]): Promise<void> {
  if (!items.length) return Promise.resolve();
  return writeTx(db, store, s => { for (const it of items) s.put(it); });
}

export function idbPut<T>(db: IDBDatabase, store: string, item: T): Promise<void> {
  return idbPutMany(db, store, [item]);
}

export async function idbClearStores(db: IDBDatabase, stores: string[]): Promise<void> {
  for (const store of stores) await writeTx(db, store, s => { s.clear(); });
}
