// Bulut senkronu: Firebase Auth (Google) + Firestore.
// Veri yolu: users/{uid}/{payments|history|projects|expenses|assetTypes|assets}/{id}. Çakışmada en son güncellenen (updatedAt) kazanır.
import * as local from './db.js';

const FB_VERSION = '13.5.0';
// Android uygulamasında Firebase uygulamanın içinden gelir, giriş telefondaki Google hesabıyla yapılır.
const native = window.OdebilNative || null;
const CDN = native ? new URL('../vendor/firebase', import.meta.url).href : `https://www.gstatic.com/firebasejs/${FB_VERSION}`;

let fb = null;        // { app, auth, db, mods }
let user = null;
let unsubs = [];
// Projeler ve varlıklar sonradan eklendi: Firebase'deki kurallar güncellenmediyse bu koleksiyonlar reddedilir.
// Böyle bir ret ödemelerin senkronunu durdurmasın.
const OPTIONAL = ['projects', 'expenses', 'assetTypes', 'assets'];
const blocked = new Set();
const isBlocked = (store, e) => OPTIONAL.includes(store) && e.code === 'permission-denied';
let onChange = () => {};
let onStatus = () => {};

export function getConfig() {
  if (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey) return window.FIREBASE_CONFIG;
  try { return JSON.parse(localStorage.getItem('fbConfig') || 'null'); } catch { return null; }
}
export function saveConfig(text) {
  const cfg = parseConfig(text);
  localStorage.setItem('fbConfig', JSON.stringify(cfg));
  return cfg;
}
// Hem JSON'u hem de Firebase konsolundaki "const firebaseConfig = {...}" metnini kabul eder.
function parseConfig(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Yapılandırma bulunamadı');
  let body = m[0];
  try { return JSON.parse(body); } catch {}
  body = body.replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":').replace(/'/g, '"').replace(/,\s*}/g, '}');
  const cfg = JSON.parse(body);
  if (!cfg.apiKey || !cfg.projectId) throw new Error('apiKey ve projectId gerekli');
  return cfg;
}

export const isConfigured = () => !!getConfig();
export const currentUser = () => user;

async function load() {
  if (fb) return fb;
  const cfg = getConfig();
  if (!cfg) throw new Error('Firebase ayarları girilmemiş');
  const [appM, authM, fsM] = await Promise.all([
    import(`${CDN}/firebase-app.js`),
    import(`${CDN}/firebase-auth.js`),
    import(`${CDN}/firebase-firestore.js`),
  ]);
  const app = appM.initializeApp(cfg);
  const auth = native ? authM.initializeAuth(app, { persistence: authM.indexedDBLocalPersistence }) : authM.getAuth(app);
  fb = { app, auth, db: fsM.getFirestore(app), authM, fsM };
  return fb;
}

export async function init(handlers) {
  onChange = handlers.onChange || onChange;
  onStatus = handlers.onStatus || onStatus;
  if (!isConfigured()) { onStatus('off'); return; }
  try {
    const { auth, authM } = await load();
    if (!native) authM.getRedirectResult(auth).catch(() => {});
    authM.onAuthStateChanged(auth, async u => {
      user = u;
      stopListening();
      if (u) { await fullSync(); listen(); } else onStatus('signed-out');
    });
  } catch (e) {
    console.warn('Firebase yüklenemedi', e);
    onStatus('error', e.message);
  }
}

const nativeCredential = async authM => authM.GoogleAuthProvider.credential(await native.googleIdToken());

export async function signIn() {
  const { auth, authM } = await load();
  if (native) return authM.signInWithCredential(auth, await nativeCredential(authM));
  const provider = new authM.GoogleAuthProvider();
  try {
    await authM.signInWithPopup(auth, provider);
  } catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) {
      await authM.signInWithRedirect(auth, provider);
    } else throw e;
  }
}

export async function signOut() {
  if (!fb) return;
  stopListening();
  await fb.authM.signOut(fb.auth);
}

/**
 * Buluttaki tüm kayıtları ve Google ile oluşan hesabı siler (Google Play hesap silme şartı).
 * Cihazdaki kayıtlara dokunmaz. Firebase yakın tarihli giriş isterse kullanıcıdan yeniden giriş alınır.
 */
export async function deleteAccount() {
  if (!user) throw new Error('Önce giriş yap');
  const { auth, authM, fsM, db } = fb;
  stopListening();
  for (const store of local.STORES) {
    let snap;
    try { snap = await fsM.getDocs(col(store)); }
    catch (e) { if (isBlocked(store, e)) continue; throw e; } // izin yoksa bulutta kaydı da yoktur
    let batch = fsM.writeBatch(db), n = 0;
    for (const d of snap.docs) {
      batch.delete(d.ref);
      if (++n === 450) { await batch.commit(); batch = fsM.writeBatch(db); n = 0; }
    }
    if (n) await batch.commit();
  }
  try {
    await authM.deleteUser(auth.currentUser);
  } catch (e) {
    if (e.code !== 'auth/requires-recent-login') throw e;
    if (native) await authM.reauthenticateWithCredential(auth.currentUser, await nativeCredential(authM));
    else await authM.reauthenticateWithPopup(auth.currentUser, new authM.GoogleAuthProvider());
    await authM.deleteUser(auth.currentUser);
  }
}

const clean = row => JSON.parse(JSON.stringify(row)); // Firestore undefined kabul etmez
const col = store => fb.fsM.collection(fb.db, 'users', user.uid, store);

/** Yerel bir değişikliği buluta gönderir (giriş yapılmışsa). Çevrimdışıysa bir sonraki tam senkronda gider. */
export async function push(store, row) {
  if (!user) return;
  try {
    await fb.fsM.setDoc(fb.fsM.doc(col(store), row.id), clean(row));
  } catch (e) {
    console.warn('Gönderilemedi, sonra denenecek', e);
    if (isBlocked(store, e)) { blocked.add(store); onStatus('partial'); }
  }
}

export async function fullSync() {
  if (!user) return;
  onStatus('syncing');
  try {
    for (const store of local.STORES) {
      let snap;
      try { snap = await fb.fsM.getDocs(col(store)); }
      catch (e) { if (!isBlocked(store, e)) throw e; blocked.add(store); continue; }
      if (blocked.delete(store) && unsubs.length) listenTo(store); // kurallar bu arada güncellenmiş
      const remote = new Map(snap.docs.map(d => [d.id, d.data()]));
      const mine = new Map((await local.getAll(store, true)).map(r => [r.id, r]));
      const toLocal = [];
      let batch = fb.fsM.writeBatch(fb.db), n = 0;
      for (const [id, r] of remote) {
        const l = mine.get(id);
        if (!l || (r.updatedAt || 0) > (l.updatedAt || 0)) toLocal.push(r);
      }
      for (const [id, l] of mine) {
        const r = remote.get(id);
        if (!r || (l.updatedAt || 0) > (r.updatedAt || 0)) {
          batch.set(fb.fsM.doc(col(store), id), clean(l));
          if (++n === 450) { await batch.commit(); batch = fb.fsM.writeBatch(fb.db); n = 0; }
        }
      }
      if (n) await batch.commit();
      if (toLocal.length) await local.putMany(store, toLocal);
    }
    await local.setMeta('lastSync', Date.now());
    let waiting = 0;
    for (const store of blocked) waiting += (await local.getAll(store)).length;
    onStatus(waiting ? 'partial' : 'synced');
    onChange();
  } catch (e) {
    console.warn('Senkron hatası', e);
    onStatus('error', e.message);
  }
}

function listen() { local.STORES.filter(s => !blocked.has(s)).forEach(listenTo); }

function listenTo(store) {
  unsubs.push(fb.fsM.onSnapshot(col(store), async snap => {
    const changed = [];
    for (const ch of snap.docChanges()) {
      if (ch.doc.metadata.hasPendingWrites) continue;
      const r = ch.doc.data();
      const l = await local.get(store, r.id);
      if (!l || (r.updatedAt || 0) > (l.updatedAt || 0)) changed.push(r);
    }
    if (changed.length) { await local.putMany(store, changed); onChange(); }
  }, e => { if (isBlocked(store, e)) blocked.add(store); else onStatus('error', e.message); }));
}

function stopListening() { unsubs.forEach(u => u()); unsubs = []; }
