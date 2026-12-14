// Ödeme simgeleri: 24x24, çizgi stili (alt çubuktaki simgelerle aynı dil).
export const ICONS = {
  card:     { label: 'Kredi kartı', d: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>' },
  home:     { label: 'Ev / kira', d: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-5h4v5"/>' },
  bolt:     { label: 'Elektrik', d: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>' },
  water:    { label: 'Su', d: '<path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/>' },
  flame:    { label: 'Doğalgaz', d: '<path d="M12 21c-4 0-6-3-6-6 0-4 4-6 4-10 3 2 3 5 3 5s1-2 3-3c1 3 2 5 2 8 0 3-2 6-6 6z"/>' },
  wifi:     { label: 'İnternet', d: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r=".8"/>' },
  phone:    { label: 'Telefon', d: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>' },
  bank:     { label: 'Kredi / banka', d: '<path d="M3 9l9-5 9 5"/><path d="M5 9v9M9.5 9v9M14.5 9v9M19 9v9M3 20h18"/>' },
  car:      { label: 'Araç', d: '<path d="M5 16V12l2-5h10l2 5v4"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="13" r=".8"/><circle cx="16.5" cy="13" r=".8"/>' },
  shield:   { label: 'Sigorta', d: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/>' },
  play:     { label: 'Abonelik', d: '<rect x="3" y="5" width="18" height="13" rx="2"/><path d="M10 9l5 2.5-5 2.5z"/><path d="M8 21h8"/>' },
  school:   { label: 'Eğitim', d: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c2 2 10 2 12 0v-5"/>' },
  receipt:  { label: 'Vergi / harç', d: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>' },
  health:   { label: 'Sağlık', d: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>' },
  cart:     { label: 'Alışveriş', d: '<path d="M3 4h2l2.5 11h11L21 7H6.5"/><circle cx="9" cy="19" r="1.3"/><circle cx="17" cy="19" r="1.3"/>' },
  dumbbell: { label: 'Spor', d: '<path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12"/>' },
  people:   { label: 'Aile / kişi', d: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2.3"/><path d="M16 15c3 0 5 2 5 4"/>' },
  tag:      { label: 'Diğer', d: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8" r="1.3"/>' },
};

// Kategori ve ad içindeki kelimelere göre tahmin (simge seçilmemişse)
const GUESS = [
  [/kredi kart|kart\b|bonus|world|maximum|axess|paraf/i, 'card'],
  [/kira|aidat|ev\b|konut/i, 'home'],
  [/elektrik/i, 'bolt'],
  [/\bsu\b|iski|aski/i, 'water'],
  [/doğalgaz|dogalgaz|igdaş|gaz/i, 'flame'],
  [/internet|fiber|modem/i, 'wifi'],
  [/telefon|gsm|turkcell|vodafone|türk telekom|hat\b/i, 'phone'],
  [/kredi|banka|taksit|borç/i, 'bank'],
  [/araç|araba|otomobil|mtv|otoyol|hgs|ogs|benzin|yakıt/i, 'car'],
  [/sigorta|kasko|dask/i, 'shield'],
  [/abonelik|netflix|spotify|youtube|disney|prime|tv/i, 'play'],
  [/okul|eğitim|kurs|dershane|üniversite/i, 'school'],
  [/vergi|harç|ceza/i, 'receipt'],
  [/sağlık|hastane|ilaç|doktor/i, 'health'],
  [/market|alışveriş/i, 'cart'],
  [/spor|gym|salon/i, 'dumbbell'],
  [/fatura/i, 'receipt'],
];

export function guessIcon(...texts) {
  const t = texts.filter(Boolean).join(' ');
  for (const [re, key] of GUESS) if (re.test(t)) return key;
  return 'tag';
}

export const iconKey = p => (p.icon && ICONS[p.icon]) ? p.icon : guessIcon(p.name, p.category);

export const svg = (key, cls = 'ico') =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${(ICONS[key] || ICONS.tag).d}</svg>`;
