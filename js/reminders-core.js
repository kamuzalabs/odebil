// Hem sayfada hem service worker'da kullanılan hatırlatma mantığı (klasik script).
(function (g) {
  const pad = n => String(n).padStart(2, '0');
  const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const daysUntil = (iso, from) => Math.round((parse(iso) - parse(from)) / 86400000);

  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('odeme-takip', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        ['payments', 'history'].forEach(s => db.objectStoreNames.contains(s) || db.createObjectStore(s, { keyPath: 'id' }));
        db.objectStoreNames.contains('meta') || db.createObjectStore('meta');
      };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  /** Bugün hatırlatılması gereken ödemeler (gecikenler dahil). */
  function due(payments, today) {
    return payments
      .filter(p => !p.deleted && p.active !== false && p.dueDate)
      .map(p => ({ p, days: daysUntil(p.dueDate, today) }))
      .filter(x => x.days <= (Number.isFinite(+x.p.remindDays) ? +x.p.remindDays : 3))
      .sort((a, b) => a.days - b.days);
  }

  function text(x) {
    const fmt = v => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: x.p.currency || 'TRY' }).format(v || 0);
    const total = Math.max(0, (+x.p.amount || 0) + (+x.p.carry || 0) - (+x.p.periodPaid || 0));
    const min = x.p.minAmount != null ? Math.max(0, +x.p.minAmount - (+x.p.periodPaid || 0)) : x.p.minRate ? Math.max(0, ((+x.p.amount || 0) + (+x.p.carry || 0)) * x.p.minRate / 100 - (+x.p.periodPaid || 0)) : null;
    const amt = fmt(total) + (min != null ? `, asgari ${fmt(min)}` : '');
    const when = x.days < 0 ? `${-x.days} gün gecikti` : x.days === 0 ? 'bugün son gün' : x.days === 1 ? 'yarın son gün' : `${x.days} gün kaldı`;
    const mode = x.p.amountMode || (x.p.estimated ? 'estimate' : x.p.partial ? 'unknown' : 'fixed');
    if (x.p.amount == null && !(+x.p.carry > 0)) return { title: `${x.p.name}: ${when}`, body: 'Bu dönemin tutarı henüz girilmedi' };
    return { title: `${x.p.name}: ${when}`, body: `${amt}${mode === 'estimate' ? ' (tahmini)' : ''}` };
  }

  /**
   * Bildirim gösterir; aynı ödeme için günde en fazla bir kez.
   * reg: ServiceWorkerRegistration. force: saat ayarını yok say.
   */
  async function run(reg, { force = false } = {}) {
    const db = await openDB();
    const t = db.transaction(['payments', 'meta'], 'readonly');
    const payments = await req(t.objectStore('payments').getAll());
    const notified = (await req(t.objectStore('meta').get('notified'))) || {};
    const hour = (await req(t.objectStore('meta').get('notifHour'))) || '09:00';
    const now = new Date();
    const today = toISO(now);
    if (!force && `${pad(now.getHours())}:${pad(now.getMinutes())}` < hour) return 0;

    let shown = 0;
    const next = {};
    for (const x of due(payments, today)) {
      const key = `${x.p.id}:${x.p.dueDate}`;
      if (notified[key] === today) { next[key] = today; continue; }
      const { title, body } = text(x);
      await reg.showNotification(title, {
        body, tag: key, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
        data: { id: x.p.id }, renotify: false,
      });
      next[key] = today; shown++;
    }
    const w = db.transaction('meta', 'readwrite');
    w.objectStore('meta').put(next, 'notified');
    return shown;
  }

  g.ReminderCore = { due, run, text };
})(typeof self !== 'undefined' ? self : window);
