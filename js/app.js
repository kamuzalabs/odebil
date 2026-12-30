import * as db from './db.js';
import * as D from './dates.js';
import * as sync from './sync.js';
import { ICONS, iconKey, guessIcon, svg } from './icons.js';
import { parseStatement, matchPayment } from './statement.js';
import { createProjects } from './projects.js';
import { createAssets } from './assets.js';

// Android uygulamasındaysak telefon özellikleri (mobile/src/native.js); tarayıcıda null.
const native = window.OdebilNative || null;

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Ayarlar (cihaza özel) ----------
const DEFAULT_CATS = ['Fatura', 'Kira', 'Kredi kartı', 'Kredi', 'Abonelik', 'Sigorta', 'Vergi', 'Eğitim', 'Diğer'];
const settings = {
  get theme() { return localStorage.getItem('theme') || 'auto'; },
  get currency() { return localStorage.getItem('currency') || 'TRY'; },
  get remind() { return +(localStorage.getItem('remind') ?? 3); },
  get savedNames() { try { return JSON.parse(localStorage.getItem('savedNames')) || []; } catch { return []; } },
  set savedNames(v) { localStorage.setItem('savedNames', JSON.stringify([...new Set(v.map(s => s.trim()).filter(Boolean))])); },
  get categories() { try { return JSON.parse(localStorage.getItem('categories')) || DEFAULT_CATS; } catch { return DEFAULT_CATS; } },
};

const money = (v, cur = 'TRY') => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: cur }).format(v || 0);
/** Farklı para birimlerini ayrı ayrı toplar: "1.200 ₺ + 50 $" */
const r2 = v => Math.round((+v || 0) * 100) / 100;
/** Bu dönem ödenmesi gereken kalan tutar: ekstre + devreden borç - bu dönem yapılan kısmi ödemeler. */
const owed = p => p.paymentId ? +p.amount || 0 : r2(Math.max(0, (+p.amount || 0) + (+p.carry || 0) - (+p.periodPaid || 0)));
/** Asgari ödeme tutarı (bu dönem ödenenler düşülmüş). */
const minDue = p => p.minAmount != null ? r2(Math.max(0, +p.minAmount - (+p.periodPaid || 0))) : p.minRate ? r2(Math.max(0, ((+p.amount || 0) + (+p.carry || 0)) * p.minRate / 100 - (+p.periodPaid || 0))) : null;

/** Tutarın sonraki dönemlerdeki davranışı: fixed | estimate | unknown (eski kayıtlarda estimated bayrağı). */
const amountMode = p => p.amountMode || (p.estimated ? 'estimate' : p.partial ? 'unknown' : 'fixed');
const noAmount = p => !p.paymentId && (p.amount == null || p.amount === '');
/** Listede gösterilecek tutar metni. */
function amountText(p) {
  if (noAmount(p)) return +p.carry > 0 ? `${money(owed(p), p.currency)} + ekstre` : 'Tutar bekleniyor';
  return `${amountMode(p) === 'estimate' ? '~' : ''}${money(owed(p), p.currency)}`;
}

function sumText(rows) {
  const by = {};
  rows.forEach(r => { by[r.currency || 'TRY'] = (by[r.currency || 'TRY'] || 0) + owed(r); });
  return Object.entries(by).map(([c, v]) => money(v, c)).join(' + ');
}

function toast(msg, ms = 2500) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- Veri işlemleri ----------
let payments = [], history = [];

let loadedOnce = false;
async function load() {
  try {
    const [pay, his, prj, exp, typ, ast] = await Promise.all(['payments', 'history', 'projects', 'expenses', 'assetTypes', 'assets'].map(s => db.getAll(s)));
    payments = pay; history = his;
    loadedOnce = true;
    render();
    projects.setData(prj, exp);
    assets.setData(typ, ast);
    scheduleNative();
  } catch (e) {
    console.warn('Veriler yüklenemedi', e);
    toast('Veriler yüklenemedi, yeniden deneniyor…');
    clearTimeout(load.retry); load.retry = setTimeout(load, 1500);
  }
}

async function save(store, row) {
  const saved = await db.put(store, row);
  sync.push(store, saved);
  return saved;
}

async function savePayment(data) {
  const existing = data.id ? payments.find(p => p.id === data.id) : null;
  const row = { ...(existing || { id: db.uid(), createdAt: Date.now(), active: true }), ...data, updatedAt: Date.now() };
  if (!existing || existing.dueDate !== row.dueDate) row.anchorDay = D.parse(row.dueDate).getDate();
  if (!row.id) row.id = db.uid();
  await save('payments', row);
  await load();
}

/**
 * Ödeme kaydeder. Tam ödemede dönem kapanır ve tarih ilerler.
 * Kısmi ödemede mode='carry' ise kalan (faiziyle) sonraki döneme devreder, mode='open' ise bu dönemde kalır.
 */
async function markPaid(id, amount, paidDate, mode = 'carry') {
  const p = payments.find(x => x.id === id);
  if (!p) return;
  amount = r2(amount);
  const total = owed(p);
  const remaining = r2(total - amount);
  const partial = remaining > 0.009 && !(noAmount(p) && !(+p.carry > 0));
  const canCarry = partial && D.nextDue(p.dueDate, p.recurrence, p.anchorDay);
  if (partial && mode === 'carry' && !canCarry) mode = 'open';

  // Geri alma için ödeme öncesi durumun anlık görüntüsü
  const before = { amount: p.amount ?? null, dueDate: p.dueDate, active: p.active !== false, carry: p.carry || 0, periodPaid: p.periodPaid || 0, instPaid: p.instPaid || 0, minAmount: p.minAmount ?? null };
  const inst = p.instTotal && !partial ? { instNo: (+p.instPaid || 0) + 1, instTotal: +p.instTotal } : {};
  await save('history', {
    id: db.uid(), paymentId: p.id, name: p.name, category: p.category, currency: p.currency,
    amount, paidDate, dueDate: p.dueDate, ...inst, before,
    ...(partial ? { partial: true, remaining, remainMode: mode } : {}),
  });

  const next = { ...p, updatedAt: Date.now() };
  let msg;
  if (partial && mode === 'open') {
    next.periodPaid = r2((+p.periodPaid || 0) + amount);
    msg = `Kısmi ödeme kaydedildi. Bu dönem kalan: ${money(remaining, p.currency)}`;
  } else {
    if (partial) {
      next.carry = r2(remaining * (1 + (+p.interest || 0) / 100));
    } else {
      next.carry = 0;
      if (p.instTotal) next.instPaid = (+p.instPaid || 0) + 1;
    }
    next.periodPaid = 0;
    next.minAmount = null; // bankanın bildirdiği asgari yalnızca o döneme ait
    if (amountMode(p) === 'unknown') next.amount = null; // yeni dönemin tutarı girilene kadar boş
    const finished = p.instTotal && next.instPaid >= +p.instTotal;
    const nextDue = D.nextDue(p.dueDate, p.recurrence, p.anchorDay);
    if (nextDue && !finished) next.dueDate = nextDue;
    else next.active = false;
    msg = partial ? `Kalan ${money(next.carry, p.currency)} ${D.human(next.dueDate)} dönemine devretti`
      : next.active ? `Ödendi. Sonraki: ${D.human(next.dueDate)}` : 'Ödendi ve tamamlandı';
  }
  await save('payments', next);
  await load();
  toast(msg);
}

async function remove(store, id) {
  const row = await db.softDelete(store, id);
  if (row) sync.push(store, row);
}

async function deletePayment(id) {
  await remove('payments', id);
  await load();
}

async function undoHistory(id) {
  const h = history.find(x => x.id === id);
  if (!h || !confirm(`"${h.name}" ödeme kaydı silinsin mi? Ödemenin son günü geri alınır.`)) return;
  const row = await db.softDelete('history', id);
  if (row) sync.push('history', row);
  const p = payments.find(x => x.id === h.paymentId);
  if (p) {
    const back = h.before ? { ...p, ...h.before } : { ...p, dueDate: h.dueDate, active: true };
    if (!h.before && h.instNo) back.instPaid = h.instNo - 1;
    await save('payments', back);
  }
  await load();
}

// ---------- Görünümler ----------
const REC = { weekly: 'Haftalık', monthly: 'Aylık', quarterly: '3 ayda bir', yearly: 'Yıllık' };
const monthShort = new Intl.DateTimeFormat('tr-TR', { month: 'short' });
const monthLong = new Intl.DateTimeFormat('tr-TR', { month: 'long' });
const weekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'long' });

function urgency(p) {
  if (p.active === false) return 'done';
  const d = D.daysUntil(p.dueDate);
  return d < 0 ? 'overdue' : d <= (p.remindDays ?? settings.remind) ? 'soon' : '';
}

function partialTags(p) {
  return [
    +p.carry > 0 && `<span class="tag warn">${money(p.carry, p.currency)} devreden</span>`,
    +p.periodPaid > 0 && `<span class="tag">${money(p.periodPaid, p.currency)} ödendi</span>`,
    (p.minRate || p.minAmount != null) && p.active !== false && !(noAmount(p) && !(+p.carry > 0)) && (minDue(p) > 0 ? `<span class="tag">asgari ${money(minDue(p), p.currency)}</span>` : `<span class="tag">asgari ödendi</span>`),
  ].filter(Boolean);
}

function dateChip(iso) {
  const d = D.parse(iso);
  return `<span class="date-chip" aria-hidden="true"><span class="m">${monthShort.format(d)}</span><span class="d">${d.getDate()}</span></span>`;
}

function paymentItem(p) {
  const u = urgency(p);
  const tags = [
    p.category && `<span class="tag">${esc(p.category)}</span>`,
    p.recurrence && p.recurrence !== 'none' && `<span class="tag">${REC[p.recurrence]}</span>`,
    p.instTotal && `<span class="tag">${(+p.instPaid || 0)}/${p.instTotal} taksit ödendi</span>`,
    ...partialTags(p),
  ].filter(Boolean).join('');
  return `<li class="item ${u}">
    ${dateChip(p.dueDate)}
    <div class="main">
      <div class="title" data-edit="${p.id}" role="button" tabindex="0" aria-label="${esc(p.name)} düzenle">${svg(iconKey(p))}<span>${esc(p.name)}</span></div>
      <div class="meta" data-edit="${p.id}">${tags}</div>
    </div>
    <div class="side">
      <div class="amount ${noAmount(p) ? 'pending' : ''}">${amountText(p)}</div>
      <div class="due ${u}">${u === 'done' ? 'Tamamlandı' : D.relative(p.dueDate)}</div>
    </div>
    ${u !== 'done' ? `<button class="paybtn" data-pay="${p.id}" aria-label="${esc(p.name)} ödendi olarak işaretle">Ödedim</button>` : ''}
  </li>`;
}

function renderLeaf(sorted) {
  const leaf = $('#leaf');
  const next = sorted[0];
  if (!next) {
    const t = new Date();
    leaf.className = 'leaf calm';
    leaf.innerHTML = `<div class="leaf-head"><span>${monthLong.format(t)}</span><span class="year">${t.getFullYear()}</span></div>
      <div class="leaf-body"><div class="leaf-day">${t.getDate()}</div>
      <div><div class="leaf-weekday">${weekday.format(t)}</div><div class="leaf-name">Bekleyen ödeme yok</div>
      <div class="muted">İlk ödemeni ekle, son gününden önce sana haber vereyim.</div></div></div>`;
    return;
  }
  const d = D.parse(next.dueDate);
  const u = urgency(next);
  const rest = sorted.length - 1;
  leaf.className = `leaf ${u}`;
  leaf.innerHTML = `<div class="leaf-head"><span>${monthLong.format(d)}</span><span class="year">${d.getFullYear()}</span></div>
    <div class="leaf-body">
      <div class="leaf-day">${d.getDate()}</div>
      <div>
        <div class="leaf-weekday">${weekday.format(d)}</div>
        <div class="leaf-name">${svg(iconKey(next), 'ico ico-lg')}${esc(next.name)}</div>
        <div class="leaf-amount ${noAmount(next) ? 'pending' : ''}">${amountText(next)}</div>
        ${partialTags(next).length ? `<div class="meta small">${partialTags(next).join('')}</div>` : ''}
        <div class="leaf-when">${D.relative(next.dueDate)}</div>
      </div>
    </div>
    <div class="leaf-foot">
      <span class="more">${rest > 0 ? `Sonra ${rest} ödeme daha var` : 'Sıradaki tek ödeme bu'}</span>
      <button class="btn ghost" data-edit="${next.id}">Düzenle</button>
      <button class="btn" data-pay="${next.id}">Ödedim</button>
    </div>`;
}

// ---------- Gelecek aylar ----------
const FORECAST_SHORT = 3, FORECAST_LONG = 12;
let forecastAll = false;
const forecastOpen = new Set(); // yeniden çizimde açık kalan aylar

/** Gelecek ayın başından itibaren her ay için ödemeler: [{ key, date, rows: [{ p, dueDate, times, amount, estimate, unknown }] }] */
function forecast(active, count) {
  const t = new Date();
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(t.getFullYear(), t.getMonth() + 1 + i, 1);
    const from = D.toISO(date), to = D.toISO(new Date(date.getFullYear(), date.getMonth() + 1, 0));
    const rows = active.flatMap(p => {
      const occ = D.occurrences(p, from, to);
      if (!occ.length) return [];
      const row = { p, dueDate: occ[0].dueDate, times: occ.length, amount: 0, estimate: false, unknown: false };
      for (const o of occ) {
        // Şu anki dönemde devreden borç ve kısmi ödemeler hesaba katılır; ileriki dönemlerde yalnızca düzenli tutar.
        const unknown = noAmount(p) || (!o.current && amountMode(p) === 'unknown');
        row.amount = r2(row.amount + (o.current ? owed(p) : unknown ? 0 : +p.amount || 0));
        row.unknown ||= unknown;
        row.estimate ||= !unknown && amountMode(p) === 'estimate';
      }
      return [row];
    }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return { key: from.slice(0, 7), date, rows };
  });
}

function forecastSum(rows) {
  const by = {};
  rows.filter(r => r.amount || !r.unknown).forEach(r => { const c = r.p.currency || 'TRY'; by[c] = (by[c] || 0) + r.amount; });
  const text = Object.entries(by).map(([c, v]) => money(v, c)).join(' + ');
  return text && (rows.some(r => r.estimate) ? '~' : '') + text;
}

function renderForecast(active) {
  const all = forecast(active, FORECAST_LONG);
  $('#forecast').classList.toggle('hidden', !all.some(m => m.rows.length));
  $('#forecastList').innerHTML = all.slice(0, forecastAll ? FORECAST_LONG : FORECAST_SHORT).map(({ key, date, rows }) => {
    const unknown = rows.filter(r => r.unknown).length;
    const note = rows.length ? `${rows.length} ödeme${unknown ? `, ${unknown} ödemenin tutarı belli değil` : ''}` : 'Ödeme yok';
    const head = `<span class="fc-month">${monthLong.format(date)} <span class="muted">${date.getFullYear()}</span></span>
      <span class="fc-sum">${forecastSum(rows) || (unknown ? 'Tutar bekleniyor' : money(0, settings.currency))}</span>
      <span class="fc-note">${note}</span>`;
    if (!rows.length) return `<li class="fc-row">${head}</li>`;
    return `<li><details data-month="${key}" ${forecastOpen.has(key) ? 'open' : ''}><summary class="fc-row">${head}</summary>
      <ul class="fc-items">${rows.map(r => `<li><span class="fc-day">${D.parse(r.dueDate).getDate()}</span><span>${esc(r.p.name)}${r.times > 1 ? ` <span class="muted">(${r.times} kez)</span>` : ''}</span>
        <span class="fc-amt ${r.unknown ? 'pending' : ''}">${r.unknown ? (r.amount ? `${money(r.amount, r.p.currency)} + belirsiz` : 'Belli değil') : `${r.estimate ? '~' : ''}${money(r.amount, r.p.currency)}`}</span></li>`).join('')}</ul></details></li>`;
  }).join('');
  $('#forecastMore').textContent = forecastAll ? 'Daha az göster' : `${FORECAST_LONG} ayı göster`;
  $('#forecastMore').setAttribute('aria-expanded', forecastAll);
}
$('#forecastMore').onclick = () => { forecastAll = !forecastAll; renderForecast(payments.filter(p => p.active !== false)); };
$('#forecastList').addEventListener('toggle', e => {
  const m = e.target.dataset?.month; if (m) forecastOpen[e.target.open ? 'add' : 'delete'](m);
}, true);

function renderDashboard() {
  const active = payments.filter(p => p.active !== false);
  const today = D.today();
  const month = today.slice(0, 7);
  const overdue = active.filter(p => D.daysUntil(p.dueDate) < 0);
  const week = active.filter(p => { const d = D.daysUntil(p.dueDate); return d >= 0 && d <= 7; });
  const monthLeft = active.filter(p => p.dueDate.slice(0, 7) <= month);
  const paidMonth = history.filter(h => h.paidDate.slice(0, 7) === month);

  $('#statOverdue').textContent = overdue.length; $('#statOverdueSum').textContent = sumText(overdue);
  $('#statWeek').textContent = week.length; $('#statWeekSum').textContent = sumText(week);
  $('#statMonth').textContent = monthLeft.length; $('#statMonthSum').textContent = sumText(monthLeft);
  $('#statPaid').textContent = paidMonth.length; $('#statPaidSum').textContent = sumText(paidMonth);

  renderForecast(active);

  const sorted = active.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  renderLeaf(sorted);
  const upcoming = sorted.slice(1, 9);
  $('#upcomingList').innerHTML = upcoming.length ? upcoming.map(p => paymentItem(p)).join('')
    : `<li class="empty">${sorted.length ? 'Başka bekleyen ödeme yok.' : 'Kira, fatura, kart: aklındaki ilk ödemeyi ekleyerek başla.'}</li>`;

  // Kategori grafiği: bu ay ödenen + bu ay vadesi gelen (varsayılan para biriminde)
  const cur = settings.currency;
  const byCat = {};
  [...paidMonth, ...monthLeft].filter(r => (r.currency || 'TRY') === cur)
    .forEach(r => { const c = r.category || 'Diğer'; byCat[c] = (byCat[c] || 0) + owed(r); });
  const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(e => e[1]));
  $('#categoryChart').innerHTML = entries.length ? entries.map(([c, v]) => `
    <div class="bar"><span>${esc(c)}</span><div class="track"><div class="fill" style="width:${(v / max * 100).toFixed(1)}%"></div></div><span>${money(v, cur)}</span></div>`).join('')
    : `<p class="muted small">Bu ay için ${cur} cinsinden kayıt yok.</p>`;

  $('#notifHint').classList.toggle('hidden', ['unsupported', 'granted'].includes(notifState()));
}

function renderPayments() {
  const q = $('#searchInput').value.trim().toLocaleLowerCase('tr');
  const f = $('#filterSelect').value;
  const rows = payments
    .filter(p => f === 'all' || (f === 'active' ? p.active !== false : p.active === false))
    .filter(p => !q || `${p.name} ${p.category} ${p.note}`.toLocaleLowerCase('tr').includes(q))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  $('#paymentList').innerHTML = rows.length ? rows.map(p => paymentItem(p)).join('') : `<li class="empty">Bu filtreyle eşleşen ödeme yok.</li>`;
}

function renderHistory() {
  const m = $('#historyMonth').value;
  const rows = history.filter(h => !m || h.paidDate.startsWith(m)).sort((a, b) => b.paidDate.localeCompare(a.paidDate));
  $('#historyTotal').textContent = rows.length ? `Toplam: ${sumText(rows)}` : '';
  $('#historyList').innerHTML = rows.length ? rows.map(h => `
    <li class="item">
      ${dateChip(h.paidDate)}
      <div class="main"><div class="title">${svg(iconKey(payments.find(p => p.id === h.paymentId) || h))}<span>${esc(h.name)}</span></div>
        <div class="meta">${h.category ? `<span class="tag">${esc(h.category)}</span>` : ''}${h.instNo ? `<span class="tag">${h.instNo}. taksit</span>` : ''}${h.partial ? `<span class="tag warn">kısmi, ${money(h.remaining, h.currency)} ${h.remainMode === 'carry' ? 'devretti' : 'kaldı'}</span>` : ''}<span class="tag">son gün ${D.human(h.dueDate)}</span></div></div>
      <div class="side"><div class="amount">${money(h.amount, h.currency)}</div></div>
      <button class="paybtn undo" data-undo="${h.id}" aria-label="${esc(h.name)} ödemesini geri al">Geri al</button>
    </li>`).join('') : `<li class="empty">Bu ay henüz bir ödemeyi işaretlemedin.</li>`;
}

function render() { renderDashboard(); renderPayments(); renderHistory(); }

// ---------- Formlar ----------
function fillCategories(select, value) {
  const cats = settings.categories;
  if (value && !cats.includes(value)) cats.push(value);
  select.innerHTML = cats.map(c => `<option ${c === value ? 'selected' : ''}>${esc(c)}</option>`).join('');
}

function openForm(p) {
  const f = $('#paymentForm');
  f.reset();
  $('#formTitle').textContent = p ? 'Ödemeyi düzenle' : 'Yeni ödeme';
  $('#deleteBtn').classList.toggle('hidden', !p);
  fillCategories(f.category, p?.category);
  const v = p || { currency: settings.currency, remindDays: settings.remind, recurrence: 'monthly', dueDate: D.today() };
  for (const k of ['id', 'name', 'amount', 'currency', 'dueDate', 'recurrence', 'remindDays', 'instTotal', 'instPaid', 'note', 'minRate', 'interest', 'carry']) {
    if (f[k] && v[k] != null) f[k].value = v[k];
  }
  // Gizli alanlar form.reset() ile temizlenmez; yeni ödemede eski id kalırsa önceki kaydın üzerine yazılır.
  f.id.value = p?.id || '';
  f.amountMode.value = p ? amountMode(p) : 'fixed';
  if (p && noAmount(p)) f.amount.value = '';
  syncAmountRequired();
  f.partial.checked = !!v.partial;
  togglePartial();
  renderIconPicker(p ? iconKey(p) : 'tag');
  renderNameHelpers();
  f.dataset.iconTouched = p?.icon ? '1' : '';
  $('#paymentDialog').showModal();
}

$('#paymentForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const data = {
    id: f.id.value || undefined, name: f.name.value.trim(), amount: f.amount.value === '' ? null : +f.amount.value, currency: f.currency.value,
    amountMode: f.amountMode.value, estimated: f.amountMode.value === 'estimate', dueDate: f.dueDate.value, recurrence: f.recurrence.value, category: f.category.value,
    remindDays: f.remindDays.value === '' ? settings.remind : +f.remindDays.value,
    instTotal: f.instTotal.value ? +f.instTotal.value : null, instPaid: f.instPaid.value ? +f.instPaid.value : 0,
    note: f.note.value.trim(),
    icon: f.icon.value || guessIcon(f.name.value, f.category.value),
    partial: f.partial.checked,
    minRate: f.partial.checked && f.minRate.value ? +f.minRate.value : null,
    interest: f.partial.checked && f.interest.value ? +f.interest.value : null,
    carry: f.partial.checked && f.carry.value ? r2(f.carry.value) : 0,
  };
  if (data.instTotal && data.instPaid < data.instTotal) data.active = true;
  if (!data.id) delete data.id;
  await savePayment(data);
  $('#paymentDialog').close();
  toast('Kaydedildi');
});
$('#cancelBtn').onclick = () => $('#paymentDialog').close();
function renderIconPicker(selected) {
  $('#iconPicker').innerHTML = Object.entries(ICONS).map(([k, v]) => `
    <label class="icon-opt" title="${v.label}"><input type="radio" name="icon" value="${k}" ${k === selected ? 'checked' : ''} aria-label="${v.label}">${svg(k)}</label>`).join('');
}
$('#iconPicker').addEventListener('change', () => { $('#paymentForm').dataset.iconTouched = '1'; });
// Simge elle seçilmediyse ad ve kategoriye göre tahmin et
function autoIcon() {
  const f = $('#paymentForm');
  if (f.dataset.iconTouched) return;
  const k = guessIcon(f.name.value, f.category.value);
  const r = f.querySelector(`#iconPicker input[value="${k}"]`); if (r) r.checked = true;
}
$('#paymentForm').name.addEventListener('input', autoIcon);
// ---- Kayıtlı adlar: formda hızlı seçim ----
function renderNameHelpers() {
  closeNameMenu();
  $('#namePickBtn').classList.toggle('hidden', !settings.savedNames.length);
  updateSaveNameBtn();
}
/** Kayıtlı adlar menüsü: formun içinde açılır (üstüne binmez), yazılan metne göre süzülür. */
function renderNameMenu() {
  const q = $('#paymentForm').name.value.trim().toLocaleLowerCase('tr');
  const all = settings.savedNames;
  const list = menuFiltered ? all.filter(n => n.toLocaleLowerCase('tr').includes(q)) : all;
  $('#savedNames').innerHTML = list.length
    ? list.map(n => `<button type="button" class="name-opt" role="option" data-name="${esc(n)}">${esc(n)}</button>`).join('')
    : `<p class="muted small name-empty">Eşleşen kayıtlı ad yok.</p>`;
}
let menuFiltered = false;
function openNameMenu(filtered = false) {
  if (!settings.savedNames.length) return;
  menuFiltered = filtered;
  renderNameMenu();
  $('#savedNames').classList.remove('hidden');
  $('#namePickBtn').setAttribute('aria-expanded', 'true');
}
function closeNameMenu() {
  $('#savedNames').classList.add('hidden');
  $('#namePickBtn').setAttribute('aria-expanded', 'false');
}
$('#namePickBtn').onclick = () => $('#savedNames').classList.contains('hidden') ? openNameMenu(false) : closeNameMenu();
function updateSaveNameBtn() {
  const n = $('#paymentForm').name.value.trim();
  const on = !!n && settings.savedNames.includes(n);
  $('#saveNameBtn').classList.toggle('on', on);
  $('#saveNameBtn').setAttribute('aria-pressed', on);
}
/** Seçilen ad daha önce kullanıldıysa (yeni ödemede) kategori, simge ve kart ayarlarını oradan al. */
function applyNameDefaults(name) {
  const f = $('#paymentForm');
  if (f.id.value) return;
  const prev = [...payments].filter(p => p.name === name).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (prev) {
    fillCategories(f.category, prev.category);
    f.currency.value = prev.currency || f.currency.value;
    f.recurrence.value = prev.recurrence || f.recurrence.value;
    if (prev.remindDays != null) f.remindDays.value = prev.remindDays;
    f.partial.checked = !!prev.partial;
    f.amountMode.value = amountMode(prev); syncAmountRequired();
    for (const k of ['minRate', 'interest']) f[k].value = prev[k] ?? '';
    togglePartial();
    const r = f.querySelector(`#iconPicker input[value="${iconKey(prev)}"]`); if (r) { r.checked = true; f.dataset.iconTouched = '1'; }
  } else autoIcon();
}
$('#savedNames').addEventListener('click', e => {
  const b = e.target.closest('[data-name]'); if (!b) return;
  const f = $('#paymentForm');
  f.name.value = b.dataset.name;
  closeNameMenu();
  applyNameDefaults(b.dataset.name);
  updateSaveNameBtn();
  f.amount.focus();
});
$('#paymentForm').name.addEventListener('change', e => applyNameDefaults(e.target.value.trim()));
$('#paymentForm').name.addEventListener('input', () => {
  updateSaveNameBtn();
  const q = $('#paymentForm').name.value.trim();
  if (q && settings.savedNames.some(n => n.toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr')) && n !== q)) openNameMenu(true);
  else closeNameMenu();
});
$('#saveNameBtn').onclick = () => {
  const n = $('#paymentForm').name.value.trim();
  if (!n) { toast('Önce bir ad yaz'); return; }
  const list = settings.savedNames;
  settings.savedNames = list.includes(n) ? list.filter(x => x !== n) : [...list, n];
  $('#savedNamesInput').value = settings.savedNames.join('\n');
  renderNameHelpers();
  toast(list.includes(n) ? 'Kayıtlı adlardan çıkarıldı' : 'Kayıtlı adlara eklendi');
};

function syncAmountRequired() {
  const f = $('#paymentForm');
  f.amount.required = f.amountMode.value !== 'unknown';
  f.amount.placeholder = f.amountMode.value === 'unknown' ? 'Bu dönem belliyse yaz' : '';
}
$('#paymentForm').amountMode.onchange = syncAmountRequired;

function togglePartial() { $('#partialFields').classList.toggle('hidden', !$('#paymentForm').partial.checked); }
$('#paymentForm').partial.onchange = togglePartial;
// Yeni ödemede kategori "Kredi kartı" seçilince kısmi ödeme seçeneğini aç
$('#paymentForm').category.onchange = e => {
  const f = $('#paymentForm');
  autoIcon();
  if (!f.id.value && /kredi kart/i.test(e.target.value) && !f.partial.checked) {
    f.partial.checked = true; if (!f.minRate.value) f.minRate.value = 20; togglePartial();
    f.amountMode.value = 'unknown'; syncAmountRequired();
  }
};
$('#deleteBtn').onclick = async () => {
  const id = $('#paymentForm').id.value;
  if (id && confirm('Bu ödeme silinsin mi?')) { await deletePayment(id); $('#paymentDialog').close(); toast('Silindi'); }
};

let payTarget = null;
function openPay(p) {
  payTarget = p;
  const f = $('#payForm');
  f.id.value = p.id; f.amount.value = noAmount(p) && !(+p.carry > 0) ? '' : owed(p); f.paidDate.value = D.today();
  const extra = [
    +p.carry > 0 && `${money(p.carry, p.currency)} devreden dahil`,
    +p.periodPaid > 0 && `${money(p.periodPaid, p.currency)} bu dönem ödendi`,
    amountMode(p) === 'estimate' && 'tahmini tutar, gerçeğini yaz',
    noAmount(p) && 'bu dönemin tutarı girilmemiş, ödediğin tutarı yaz',
  ].filter(Boolean).join(', ');
  $('#payInfo').textContent = `${p.name}, son gün ${D.human(p.dueDate)}${extra ? `. ${extra}` : ''}`;
  $('#payQuick').classList.toggle('hidden', !p.partial);
  const md = minDue(p);
  $('#payQuick [data-fill=min]').classList.toggle('hidden', md == null);
  if (md != null) $('#payQuick [data-fill=min]').textContent = `Asgari ${money(md, p.currency)}`;
  $('#payQuick [data-fill=full]').textContent = `Tamamı ${money(owed(p), p.currency)}`;
  f.remainMode.value = D.nextDue(p.dueDate, p.recurrence, p.anchorDay) ? 'carry' : 'open';
  f.querySelector('[value=carry]').disabled = !D.nextDue(p.dueDate, p.recurrence, p.anchorDay);
  updateRemain();
  $('#payDialog').showModal();
}
function updateRemain() {
  const p = payTarget; if (!p) return;
  const f = $('#payForm');
  const remaining = r2(owed(p) - (+f.amount.value || 0));
  const show = remaining > 0.009 && f.amount.value !== '';
  $('#remainBox').classList.toggle('hidden', !show);
  if (!show) return;
  $('#remainText').textContent = `Kalan ${money(remaining, p.currency)} ne olsun?`;
  const withInt = r2(remaining * (1 + (+p.interest || 0) / 100));
  $('#carryLabel').textContent = +p.interest ? `Sonraki döneme devret (%${String(p.interest).replace('.', ',')} faizle ${money(withInt, p.currency)})` : 'Sonraki döneme devret';
}
$('#payForm').amount.addEventListener('input', updateRemain);
$('#payQuick').addEventListener('click', e => {
  const b = e.target.closest('[data-fill]'); if (!b || !payTarget) return;
  $('#payForm').amount.value = b.dataset.fill === 'min' ? minDue(payTarget) : owed(payTarget);
  updateRemain();
});
$('#payForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  await markPaid(f.id.value, f.amount.value, f.paidDate.value, f.remainMode.value);
  $('#payDialog').close();
});
$('#payCancelBtn').onclick = () => $('#payDialog').close();

document.addEventListener('click', e => {
  const t = e.target.closest('[data-edit],[data-pay],[data-undo],[data-view],[data-action]');
  if (!t) return;
  if (t.dataset.edit) openForm(payments.find(p => p.id === t.dataset.edit));
  else if (t.dataset.pay) openPay(payments.find(p => p.id === t.dataset.pay));
  else if (t.dataset.undo) undoHistory(t.dataset.undo);
  else if (t.dataset.view) showView(t.dataset.view);
  else if (t.dataset.action === 'enable-notif') enableNotifications();
});
const projects = createProjects({
  save, remove, reload: load, showView, money, esc, dateChip, toast, uid: db.uid, defaultCurrency: () => settings.currency,
});
const assets = createAssets({ save, remove, reload: load, money, esc, toast, uid: db.uid });
// Ortadaki "Ekle" bulunulan ekrana göre çalışır
let view = 'dashboard';
const ADD = {
  projects: ['Proje ekle', () => projects.newProject()],
  project: ['Gider ekle', () => projects.newExpense()],
  assets: ['Varlık ekle', () => assets.newAsset()],
};
const addAction = () => ADD[view] || ['Ödeme ekle', () => openForm(null)];
$('#fab').onclick = () => addAction()[1]();
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-edit][role=button]')) { e.preventDefault(); e.target.click(); }
});

function showView(name) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  view = name;
  const tab = ['projects', 'project', 'assets'].includes(name) ? 'payments' : name; // Projeler ve Varlıklar, Ödemeler sekmesinin altında
  $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === tab));
  $('#fab').setAttribute('aria-label', addAction()[0]);
  window.scrollTo(0, 0);
}

$('#searchInput').oninput = renderPayments;
$('#filterSelect').onchange = renderPayments;
$('#historyMonth').value = D.today().slice(0, 7);
$('#historyMonth').onchange = renderHistory;

// ---------- Ekstreden güncelle (SMS / e-posta metni) ----------
const NEW_CARD = '__new__';
function openStatement(text = '') {
  const f = $('#stmtForm');
  f.reset();
  f.text.value = text;
  fillStatement();
  $('#stmtDialog').showModal();
}
let stmtParsed = null;
function fillStatement() {
  const f = $('#stmtForm');
  const r = stmtParsed = parseStatement(f.text.value);
  const { best, candidates } = matchPayment(r, payments);
  const others = payments.filter(p => p.active !== false && !candidates.includes(p));
  const opt = p => `<option value="${p.id}">${esc(p.name)}</option>`;
  f.target.innerHTML = (best ? '' : '<option value="">Seç…</option>')
    + candidates.map(opt).join('')
    + (others.length ? `<optgroup label="Diğer ödemeler">${others.map(opt).join('')}</optgroup>` : '')
    + `<option value="${NEW_CARD}">+ Yeni kredi kartı ödemesi oluştur</option>`;
  f.target.value = best ? best.id : (payments.length ? '' : NEW_CARD);
  if (r.total != null) f.total.value = r.total;
  if (r.min != null) f.min.value = r.min;
  if (r.dueDate) f.dueDate.value = r.dueDate;
  const bits = [r.bank, r.last4 && `son 4 hane ${r.last4}`].filter(Boolean).join(', ');
  $('#stmtFound').textContent = !f.text.value.trim() ? ''
    : r.ok ? `Bulunan: ${bits || 'banka belirlenemedi'}. Bilgileri kontrol et, gerekirse düzelt.`
    : 'Metinde tutar ya da tarih bulunamadı. Alanları elle doldurabilirsin.';
}
$('#stmtForm').text.addEventListener('input', fillStatement);
$('#stmtBtn').onclick = () => openStatement();
$('#stmtCancelBtn').onclick = () => $('#stmtDialog').close();
$('#stmtForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  if (!f.target.value) { toast('Hangi ödemenin güncelleneceğini seç'); f.target.focus(); return; }
  const upd = {
    amount: r2(f.total.value), dueDate: f.dueDate.value,
    minAmount: f.min.value === '' ? null : r2(f.min.value),
    carry: 0, periodPaid: 0, partial: true, active: true,
  };
  if (stmtParsed?.last4) upd.cardLast4 = stmtParsed.last4;
  if (f.target.value === NEW_CARD) {
    await savePayment({
      name: `${stmtParsed?.bank || 'Kredi'} kartı${stmtParsed?.last4 ? ` (${stmtParsed.last4})` : ''}`,
      currency: 'TRY', category: settings.categories.find(c => /kredi kart/i.test(c)) || 'Kredi kartı',
      icon: 'card', recurrence: 'monthly', amountMode: 'unknown', remindDays: settings.remind, ...upd,
    });
  } else {
    const p = payments.find(x => x.id === f.target.value);
    await savePayment({ ...p, ...upd });
  }
  $('#stmtDialog').close();
  toast('Ekstre bilgileri kaydedildi');
});

/** Android Paylaş menüsünden gelen metni yakala (manifest share_target). */
function handleShareTarget() {
  const q = new URLSearchParams(location.search);
  const text = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).join('\n').trim();
  if (!text) return;
  window.history.replaceState(null, '', location.pathname);
  showView('payments');
  openStatement(text);
}

// ---------- Ayarlar ekranı ----------
function applyTheme() { document.documentElement.dataset.theme = settings.theme; native?.setTheme(settings.theme); }
applyTheme();
$('#themeSelect').value = settings.theme;
$('#themeSelect').onchange = e => { localStorage.setItem('theme', e.target.value); applyTheme(); };
$('#defaultCurrency').value = settings.currency;
$('#defaultCurrency').onchange = e => { localStorage.setItem('currency', e.target.value); render(); };
$('#defaultRemind').value = settings.remind;
$('#defaultRemind').onchange = e => localStorage.setItem('remind', e.target.value);
$('#savedNamesInput').value = settings.savedNames.join('\n');
$('#savedNamesInput').onchange = e => { settings.savedNames = e.target.value.split('\n'); e.target.value = settings.savedNames.join('\n'); };
$('#categoriesInput').value = settings.categories.join(', ');
$('#categoriesInput').onchange = e => {
  const list = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
  localStorage.setItem('categories', JSON.stringify(list.length ? list : DEFAULT_CATS));
};

// Yedekleme
function download(name, text, type) {
  if (native) {
    native.saveFile(name, text, type).then(saved => saved && toast('Dosya kaydedildi'), e => toast(e.message));
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#exportJsonBtn').onclick = async () => {
  const data = { app: 'odebil', version: 1, exportedAt: new Date().toISOString(),
    payments: await db.getAll('payments', true), history: await db.getAll('history', true),
    projects: await db.getAll('projects', true), expenses: await db.getAll('expenses', true),
    assetTypes: await db.getAll('assetTypes', true), assets: await db.getAll('assets', true),
    settings: { savedNames: settings.savedNames, categories: settings.categories } };
  download(`odebil-yedek-${D.today()}.json`, JSON.stringify(data, null, 2), 'application/json');
};
$('#exportCsvBtn').onclick = () => {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Ad', 'Kategori', 'Tutar', 'Para birimi', 'Son gün', 'Ödeme tarihi'].join(';'),
    ...history.map(h => [h.name, h.category, String(h.amount).replace('.', ','), h.currency, h.dueDate, h.paidDate].map(q).join(';'))];
  download(`odebil-gecmis-${D.today()}.csv`, '﻿' + lines.join('\n'), 'text/csv');
};
$('#importInput').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    let n = 0;
    for (const store of db.STORES) {
      for (const r of data[store] || []) {
        const cur = await db.get(store, r.id);
        if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) { await db.put(store, r); sync.push(store, r); n++; }
      }
    }
    if (data.settings?.savedNames) { settings.savedNames = [...settings.savedNames, ...data.settings.savedNames]; $('#savedNamesInput').value = settings.savedNames.join('\n'); }
    await load(); toast(`${n} kayıt içe aktarıldı`);
  } catch (err) { toast('Dosya okunamadı: ' + err.message); }
  e.target.value = '';
};

// ---------- Bildirimler ----------
let swReg = null;

const isAndroidApp = () => document.referrer.startsWith('android-app://');
const notifState = () => native ? native.notifState : 'Notification' in window ? Notification.permission : 'unsupported';
const NOTIF_SETTINGS_HINT = native ? 'Telefonun Ayarlar → Uygulamalar → ÖdeBil Mobil → Bildirimler bölümünden izin ver.' : isAndroidApp()
  ? 'Telefonun Ayarlar → Uygulamalar → ÖdeBil → Bildirimler bölümünden izin ver.'
  : 'Tarayıcının site ayarlarından bu siteye bildirim izni ver.';

function notifStatusText() {
  const p = notifState();
  if (p === 'unsupported') return 'Bu tarayıcı bildirimleri desteklemiyor.';
  const base = p === 'granted' ? 'Bildirimler açık.' : p === 'denied' ? 'Bildirimler engellenmiş. ' + NOTIF_SETTINGS_HINT : 'Bildirim izni verilmedi.';
  if (native) return base + (p === 'granted' ? ' Uygulama kapalıyken de her gün seçtiğin saatte gelir.' : '');
  const standalone = matchMedia('(display-mode: standalone)').matches || isAndroidApp();
  return base + (standalone ? '' : ' Android\'de en iyi sonuç için uygulamayı ana ekrana ekle.');
}

async function enableNotifications() {
  if (native) return enableNativeNotifications();
  if (!('Notification' in window)) return toast('Bildirim desteklenmiyor');
  if (Notification.permission === 'denied') {
    $('#notifStatus').textContent = notifStatusText();
    return toast('Bildirimler kapalı. ' + NOTIF_SETTINGS_HINT, 6000);
  }
  toast('Bildirim izni isteniyor…');
  let p;
  try {
    // Bazı Android uygulama sarmalayıcılarında istek hiç yanıt vermeyebilir; 15 sn sonra vazgeç.
    p = await Promise.race([
      Notification.requestPermission(),
      new Promise(r => setTimeout(() => r(Notification.permission), 15000)),
    ]);
  } catch (e) { p = Notification.permission; }
  $('#notifStatus').textContent = notifStatusText();
  if (p === 'granted') {
    await registerPeriodic();
    checkReminders(true);
    toast('Bildirimler açıldı');
  } else {
    toast('Bildirim izni verilmedi. ' + NOTIF_SETTINGS_HINT, 6000);
  }
  renderDashboard();
}

function showNotifState() {
  $('#notifStatus').textContent = notifStatusText();
  $('#notifHint').classList.toggle('hidden', ['unsupported', 'granted'].includes(notifState()));
}

async function enableNativeNotifications() {
  if (notifState() === 'denied') return native.openNotifSettings();
  const p = await native.requestNotif();
  showNotifState();
  if (p !== 'granted') return toast('Bildirim izni verilmedi. ' + NOTIF_SETTINGS_HINT, 6000);
  await scheduleNative();
  toast('Bildirimler açıldı');
}

/** Güncel ödemeleri telefonun günlük hatırlatma alarmına verir. */
async function scheduleNative() {
  if (!native) return;
  try { await native.setReminders(payments, await db.getMeta('notifHour')); } catch (e) { console.warn('Hatırlatma kurulamadı', e); }
}

// Ayarlardan izin verip geri dönünce durumu tazele.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !('Notification' in window)) return;
  $('#notifStatus').textContent = notifStatusText();
  $('#notifHint').classList.toggle('hidden', Notification.permission === 'granted');
  if (Notification.permission === 'granted') { registerPeriodic(); checkReminders(); }
});

async function registerPeriodic() {
  try {
    if (swReg && 'periodicSync' in swReg) {
      const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
      if (st.state === 'granted') await swReg.periodicSync.register('reminders', { minInterval: 12 * 3600 * 1000 });
    }
  } catch (e) { console.info('Periyodik senkron yok', e); }
}

async function checkReminders(force = false) {
  if (!swReg || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { await window.ReminderCore.run(swReg, { force }); } catch (e) { console.warn(e); }
}

$('#testNotifBtn').onclick = async () => {
  if (native) return notifState() === 'granted' ? native.testNotif() : enableNotifications();
  if (Notification.permission !== 'granted') return enableNotifications();
  await swReg?.showNotification('ÖdeBil test bildirimi', { body: 'Bildirimler çalışıyor 🎉', icon: 'icons/icon-192.png' });
};
db.getMeta('notifHour').then(v => { if (v) $('#notifHour').value = v; });
$('#notifHour').onchange = async e => { await db.setMeta('notifHour', e.target.value || '09:00'); scheduleNative(); };

// ---------- Bulut ----------
function setSyncStatus(state, msg) {
  const badge = $('#syncBadge');
  const u = sync.currentUser();
  const map = {
    off: ['Cihazda', 'Bağlı değil, kayıtlar yalnızca bu cihazda. Bağlamak için aşağıdaki Firebase ayarlarını doldur.'],
    'signed-out': ['Cihazda', 'Firebase hazır. Senkron için giriş yap.'],
    syncing: ['Senkronlanıyor…', 'Senkronlanıyor…'],
    synced: ['☁ Senkron', `${u?.email || ''} ile senkron. Son: ${new Date().toLocaleTimeString('tr-TR')}`],
    partial: ['⚠ Kısmi senkron', 'Ödemelerin senkron, ama projelerin veya varlıkların buluta gitmiyor. Firebase konsolunda Firestore → Rules bölümüne depodaki firestore.rules dosyasını yapıştırıp Publish de.'],
    error: ['⚠ Senkron hatası', `Hata: ${msg || ''}`],
  };
  const [b, s] = map[state] || map.off;
  badge.textContent = b; $('#cloudStatus').textContent = s;
  $('#loginBtn').classList.toggle('hidden', !!u);
  $('#logoutBtn').classList.toggle('hidden', !u);
  $('#syncNowBtn').classList.toggle('hidden', !u);
  $('#deleteAccountBtn').classList.toggle('hidden', !u);
}

$('#loginBtn').onclick = async () => {
  if (!sync.isConfigured()) { toast('Önce Firebase ayarlarını gir'); $('details').open = true; return; }
  try { await sync.signIn(); } catch (e) {
    if (native && e.code === 'cancelled') return;
    toast('Giriş başarısız: ' + (native ? e.message : e.code || e.message), native ? 8000 : 2500);
  }
};
$('#logoutBtn').onclick = async () => { await sync.signOut(); toast('Çıkış yapıldı. Kayıtlar cihazda kalır.'); };
$('#syncNowBtn').onclick = () => sync.fullSync();
$('#deleteAccountBtn').onclick = async () => {
  if (!confirm('Buluttaki tüm ödeme, geçmiş, proje ve varlık kayıtların ile ÖdeBil hesabın kalıcı olarak silinecek. Bu cihazdaki kayıtlar kalır. Devam edilsin mi?')) return;
  try { await sync.deleteAccount(); toast('Bulut verilerin ve hesabın silindi'); }
  catch (e) { toast('Silinemedi: ' + (e.code || e.message)); sync.fullSync(); }
};
$('#fbConfigInput').value = localStorage.getItem('fbConfig') || '';
$('#saveFbConfigBtn').onclick = () => {
  try { sync.saveConfig($('#fbConfigInput').value); toast('Kaydedildi, yeniden yükleniyor'); setTimeout(() => location.reload(), 800); }
  catch (e) { toast('Geçersiz yapılandırma: ' + e.message); }
};

/** Açık pencereleri kapatır; kapattıysa true döner. */
function closeDialogs() {
  const open = $$('dialog[open]');
  open.forEach(d => d.close());
  return open.length > 0;
}

// ---------- Başlat ----------
(async function start() {
  // Önce veriyi göster; service worker kaydı ekranı bekletmesin.
  await load();
  handleShareTarget();
  setSyncStatus(sync.isConfigured() ? 'signed-out' : 'off');
  sync.init({ onChange: load, onStatus: setSyncStatus });
  $('#notifStatus').textContent = notifStatusText();

  if (native) {
    native.onShare(text => { closeDialogs(); showView('payments'); openStatement(text); });
    native.onPay(id => {
      const p = payments.find(x => x.id === id);
      if (p) { closeDialogs(); showView('dashboard'); openPay(p); }
    });
    native.onBack(() => {
      if (closeDialogs()) return true;
      if (view === 'dashboard') return false;
      showView(view === 'project' ? 'projects' : 'dashboard');
      return true;
    });
    const tick = async () => {
      const before = notifState();
      if (await native.refreshNotifState() !== before) scheduleNative();
      showNotifState();
    };
    await tick();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  } else if ('serviceWorker' in navigator) {
    try {
      swReg = await navigator.serviceWorker.register('sw.js');
      swReg = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(swReg), 5000))]);
    } catch (e) { console.warn('SW kaydedilemedi', e); }
  }
  await registerPeriodic();
  checkReminders();
  setInterval(checkReminders, 30 * 60 * 1000);

  // Arka plandan dönüşte (uygulama değiştirme, ekran kilidi, geri-ileri önbelleği) veriyi tazele
  const refresh = () => { load(); checkReminders(); if (sync.currentUser()) sync.fullSync(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
  window.addEventListener('focus', () => { if (!loadedOnce) load(); });
})();
