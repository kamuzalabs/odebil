// Tarihler 'YYYY-MM-DD' metni olarak yerel saatle tutulur.
export const pad = n => String(n).padStart(2, '0');
export const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const today = () => toISO(new Date());

export function daysUntil(iso, from = today()) {
  return Math.round((parse(iso) - parse(from)) / 86400000);
}

function addMonths(iso, months, anchorDay) {
  const d = parse(iso);
  const day = anchorDay || d.getDate();
  const target = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  return toISO(target);
}

/** Tekrarlayan ödemenin bir sonraki son ödeme gününü döndürür. anchorDay: ayın 31'i gibi günleri korur. */
export function nextDue(iso, recurrence, anchorDay) {
  switch (recurrence) {
    case 'weekly': { const d = parse(iso); d.setDate(d.getDate() + 7); return toISO(d); }
    case 'monthly': return addMonths(iso, 1, anchorDay);
    case 'quarterly': return addMonths(iso, 3, anchorDay);
    case 'yearly': return addMonths(iso, 12, anchorDay);
    default: return null;
  }
}

/**
 * Aktif bir ödemenin [from, to] aralığındaki son ödeme günleri. Kalan taksit sayısını aşmaz.
 * current: kaydın şu anki dönemi mi (tutarı kesin), yoksa ileriki bir tekrar mı.
 */
export function occurrences(p, from, to) {
  const anchor = p.anchorDay || parse(p.dueDate).getDate();
  let left = p.instTotal ? Math.max(1, p.instTotal - (+p.instPaid || 0)) : Infinity;
  const out = [];
  for (let iso = p.dueDate, current = true; iso && iso <= to && left > 0; iso = nextDue(iso, p.recurrence, anchor), current = false, left--) {
    if (iso >= from) out.push({ dueDate: iso, current });
  }
  return out;
}

const fmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
export const human = iso => fmt.format(parse(iso));

export function relative(iso) {
  const n = daysUntil(iso);
  if (n === 0) return 'Bugün';
  if (n === 1) return 'Yarın';
  if (n === -1) return 'Dün';
  if (n < 0) return `${-n} gün gecikti`;
  return `${n} gün kaldı`;
}
