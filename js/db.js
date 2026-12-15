// Cihazda kayıt: IndexedDB. Silinen kayıtlar senkron için "deleted" bayrağıyla tutulur.
const DB_NAME = 'odeme-takip';
const DB_VERSION = 1;
export const STORES = ['payments', 'history'];

let dbPromise;
/**
 * Veritabanı bağlantısı. Android'de uygulama arka plana atılınca tarayıcı bağlantıyı kapatabilir
 * ya da açma isteği takılı kalabilir; bu yüzden zaman aşımı, yeniden deneme ve kapanınca sıfırlama var.
 */
function openOnce(timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Veritabanı açılamadı (zaman aşımı)')), timeoutMs);
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      const db = req.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { clearTimeout(timer); reject(req.error); };
    req.onblocked = () => console.warn('Veritabanı başka bir sekmede kilitli');
  });
}
function open() {
  if (!dbPromise) {
    dbPromise = (async () => {
      let lastErr;
      for (const ms of [3000, 5000, 8000]) {
        try { return await openOnce(ms); } catch (e) { lastErr = e; }
      }
      throw lastErr;
    })();
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function runTx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode); // bağlantı kapandıysa burada InvalidStateError fırlar
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('İşlem iptal edildi'));
  });
}

async function tx(store, mode, fn) {
  try {
    return await runTx(await open(), store, mode, fn);
  } catch (e) {
    // Kapanmış bağlantı: bir kez yeniden bağlanıp tekrar dene
    if (e && (e.name === 'InvalidStateError' || /closing|closed/i.test(e.message || ''))) {
      dbPromise = null;
      return runTx(await open(), store, mode, fn);
    }
    throw e;
  }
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
