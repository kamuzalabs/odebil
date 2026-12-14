// Banka ekstre SMS / e-posta metninden dönem borcu, asgari tutar, son ödeme günü ve kart bilgisini çıkarır.
// Bankaların tek bir standardı yok; anahtar kelimelere ve yakınlığa göre tahmin edilir, kullanıcı onaylar.

const TR = { 'ı': 'i', 'İ': 'i', 'ş': 's', 'Ş': 's', 'ğ': 'g', 'Ğ': 'g', 'ü': 'u', 'Ü': 'u', 'ö': 'o', 'Ö': 'o', 'ç': 'c', 'Ç': 'c' };
/** Küçük harf + Türkçe karakterleri sadeleştirir. Uzunluk korunur, böylece konumlar eşleşir. */
export const norm = s => String(s || '').replace(/[ıİşŞğĞüÜöÖçÇ]/g, c => TR[c]).toLowerCase();

export const BANKS = [
  { name: 'Garanti BBVA', keys: ['garanti', 'bonus'] },
  { name: 'Yapı Kredi', keys: ['yapi kredi', 'yapikredi', 'ykb', 'world'] },
  { name: 'Akbank', keys: ['akbank', 'axess', 'wings'] },
  { name: 'İş Bankası', keys: ['is bankasi', 'isbank', 'maximum', 'maximiles'] },
  { name: 'QNB', keys: ['qnb', 'finansbank', 'cardfinans'] },
  { name: 'TEB', keys: ['teb', 'cepteteb'] },
  { name: 'Ziraat', keys: ['ziraat', 'bankkart'] },
  { name: 'Halkbank', keys: ['halkbank', 'paraf'] },
  { name: 'VakıfBank', keys: ['vakifbank', 'vakif'] },
  { name: 'DenizBank', keys: ['denizbank', 'deniz bonus'] },
  { name: 'ING', keys: ['ing ', 'ingbank'] },
  { name: 'Enpara', keys: ['enpara'] },
  { name: 'HSBC', keys: ['hsbc', 'advantage'] },
  { name: 'Kuveyt Türk', keys: ['kuveyt'] },
  { name: 'Şekerbank', keys: ['sekerbank'] },
  { name: 'Odeabank', keys: ['odeabank', 'bank\'o card'] },
  { name: 'Fibabanka', keys: ['fibabanka'] },
  { name: 'Albaraka', keys: ['albaraka'] },
];

const MONTHS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
const pad = n => String(n).padStart(2, '0');

function findDates(t) {
  const out = [];
  const num = /(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/g;
  let m;
  while ((m = num.exec(t))) {
    let [, d, mo, y] = m; d = +d; mo = +mo; y = +y; if (y < 100) y += 2000;
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) out.push({ iso: `${y}-${pad(mo)}-${pad(d)}`, at: m.index });
  }
  const word = new RegExp(`(\\d{1,2})\\s+(${MONTHS.join('|')})(?:\\s+(\\d{4}))?`, 'g');
  while ((m = word.exec(t))) {
    const d = +m[1], mo = MONTHS.indexOf(m[2]) + 1;
    let y = m[3] ? +m[3] : new Date().getFullYear();
    if (!m[3] && mo < new Date().getMonth() + 1) y++;
    if (d >= 1 && d <= 31) out.push({ iso: `${y}-${pad(mo)}-${pad(d)}`, at: m.index });
  }
  return out;
}

/** "1.234,56" → 1234.56 ; "1234.56" ve "1,234.56" de desteklenir. */
export function parseAmount(s) {
  s = s.replace(/\s/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s) || /^\d+(,\d{1,2})$/.test(s)) return +s.replace(/\./g, '').replace(',', '.');
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) return +s.replace(/,/g, '');
  return +s.replace(',', '.');
}

function findAmounts(t) {
  const out = [];
  const N = '(\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
  const re = new RegExp(`${N}\\s*(?:tl|try|₺)(?![a-z])|(?:₺|tl|try)\\s*${N}`, 'g');
  let m;
  while ((m = re.exec(t))) out.push({ value: parseAmount(m[1] || m[2]), at: m.index, end: m.index + m[0].length });
  return out.filter(a => a.value > 0);
}

const KW = {
  min: /asgari/g,
  total: /(donem borcu|ekstre borcu|ekstre tutari|hesap ozeti borcu|hesap ozeti tutari|toplam borc|guncel borc|borcunuz|borc tutari|ekstre(?:niz|si)?\s+(?:kesildi|olustu)|odenmesi gereken)/g,
  due: /(son odeme|son odeme tarihi|sot\b|vade)/g,
};
function positions(t, re) { const r = []; let m; re.lastIndex = 0; while ((m = re.exec(t))) r.push({ at: m.index, end: m.index + m[0].length }); return r; }
/** Bir konuma en yakın anahtar kelimenin uzaklığı (öncesi tercih edilir). */
function dist(at, end, list) {
  let best = Infinity;
  for (const k of list) {
    const d = k.end <= at ? at - k.end : k.at >= end ? (k.at - end) * 1.6 : 0;
    best = Math.min(best, d);
  }
  return best;
}

export function parseStatement(raw) {
  const t = norm(raw);
  const amounts = findAmounts(t);
  const dates = findDates(t);
  const kMin = positions(t, KW.min), kTot = positions(t, KW.total), kDue = positions(t, KW.due);

  let min = null, total = null;
  for (const a of amounts) {
    a.dMin = dist(a.at, a.end, kMin);
    a.dTot = dist(a.at, a.end, kTot);
  }
  const minC = amounts.filter(a => a.dMin < 40 && a.dMin <= a.dTot).sort((x, y) => x.dMin - y.dMin)[0];
  if (minC) min = minC.value;
  const rest = amounts.filter(a => a !== minC);
  const totC = rest.filter(a => a.dTot < 60).sort((x, y) => x.dTot - y.dTot)[0]
    || rest.sort((x, y) => y.value - x.value)[0];
  if (totC) total = totC.value;
  if (total != null && min != null && min > total) [min, total] = [total, min];

  let dueDate = null;
  if (dates.length) {
    const scored = dates.map(d => ({ ...d, s: dist(d.at, d.at + 10, kDue) }));
    const near = scored.filter(d => d.s < 50).sort((a, b) => a.s - b.s)[0];
    dueDate = (near || scored.sort((a, b) => b.iso.localeCompare(a.iso))[0]).iso;
  }

  const l4 = t.match(/(\d{4})\s*(?:ile biten|ile sonlanan|nolu|no'lu|numarali)/)
    || t.match(/(?:\*{2,}|x{2,}|•{2,}|son 4 hanesi|son dort hanesi)\s*(\d{4})/)
    || t.match(/\d{4}\s*(?:\*{4}|x{4})\s*(?:\*{4}|x{4})\s*(\d{4})/);
  const last4 = l4 ? l4[1] : null;

  const has = k => k.length <= 4 ? new RegExp(`(^|[^a-z])${k.trim()}([^a-z]|$)`).test(t) : t.includes(k);
  const bank = BANKS.find(b => b.keys.some(has)) || null;

  return { total, min, dueDate, last4, bank: bank?.name || null, bankKeys: bank?.keys || [], ok: total != null || dueDate != null };
}

/** Ödemeler arasından ekstreye en uygun kredi kartını puanlayarak seçer. */
export function matchPayment(parsed, payments) {
  const cards = payments.filter(p => !p.deleted && p.active !== false);
  const scored = cards.map(p => {
    const txt = norm(`${p.name} ${p.note || ''} ${p.category || ''}`);
    let s = 0;
    if (p.partial || /kredi kart/.test(txt)) s += 2;
    if (parsed.last4 && (p.cardLast4 === parsed.last4 || txt.includes(parsed.last4))) s += 10;
    if (parsed.bankKeys.some(k => txt.includes(k.trim()))) s += 5;
    return { p, s };
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
  const cardsOnly = scored.filter(x => x.s >= 2);
  // Tek kart varsa o; bankaya/son 4 haneye göre açık ara önde olan varsa o.
  if (scored[0] && scored[0].s >= 5 && (!scored[1] || scored[0].s > scored[1].s)) return { best: scored[0].p, candidates: cardsOnly.map(x => x.p) };
  if (cardsOnly.length === 1) return { best: cardsOnly[0].p, candidates: cardsOnly.map(x => x.p) };
  return { best: null, candidates: cardsOnly.map(x => x.p) };
}
