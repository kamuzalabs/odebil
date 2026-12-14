// Cihazda kayıt: IndexedDB. Silinen kayıtlar senkron için "deleted" bayrağıyla tutulur.
const DB_NAME = 'odeme-takip';
const DB_VERSION = 1;
export const STORES = ['payments', 'history'];

let dbPromise;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
  }));
}

const reqP = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const getAll = (store, includeDeleted = false) =>
  tx(store, 'readonly', s => reqP(s.getAll())).then(rows => includeDeleted ? rows : rows.filter(r => !r.deleted));

export const get = (store, id) => tx(store, 'readonly', s => reqP(s.get(id)));

/** Kaydı yazar; updatedAt verilmemişse şimdiki zamanı koyar. */
export const put = (store, obj) => {
  const row = { ...obj, updatedAt: obj.updatedAt ?? Date.now() };
  return tx(store, 'readwrite', s => { s.put(row); return row; });
};

export const putMany = (store, rows) => tx(store, 'readwrite', s => { rows.forEach(r => s.put(r)); });

export const softDelete = async (store, id) => {
  const row = await get(store, id);
  if (row) return put(store, { ...row, deleted: true, updatedAt: Date.now() });
};

export const getMeta = key => tx('meta', 'readonly', s => reqP(s.get(key)));
export const setMeta = (key, value) => tx('meta', 'readwrite', s => { s.put(value, key); });

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
