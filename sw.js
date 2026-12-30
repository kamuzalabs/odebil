// Service worker: çevrimdışı çalışma + arka planda hatırlatma.
const CACHE = 'odebil-v20';
const SHELL = [
  './', 'index.html', 'gizlilik.html', 'styles.css', 'manifest.webmanifest', 'firebase-config.js',
  'js/app.js', 'js/db.js', 'js/dates.js', 'js/sync.js', 'js/reminders-core.js', 'js/icons.js', 'js/statement.js', 'js/projects.js', 'js/assets.js',
  'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/bricolage-latin.woff2', 'fonts/bricolage-latin-ext.woff2',
];
importScripts('js/reminders-core.js');

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Kendi dosyalarımız: önce ağ, olmazsa önbellek (güncellemeler hemen gelsin, çevrimdışı da çalışsın).
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});

// Android Chrome'da kurulu PWA için periyodik arka plan senkronu (tarayıcı sıklığı kendisi belirler, ~günde 1).
self.addEventListener('periodicsync', e => {
  if (e.tag === 'reminders') e.waitUntil(self.ReminderCore.run(self.registration));
});

self.addEventListener('message', e => {
  if (e.data === 'check-reminders') e.waitUntil(self.ReminderCore.run(self.registration));
});

// İleride web push (GitHub Actions) eklenirse buradan gösterilir.
self.addEventListener('push', e => {
  const d = e.data ? e.data.json() : { title: 'ÖdeBil', body: 'Yaklaşan ödemelerin var' };
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: 'icons/icon-192.png' }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
