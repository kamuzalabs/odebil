// Varlıklar: altın, döviz gibi birikimler. Değerleri, her türe elle girilen kurla TL olarak hesaplanır.
// Tür: { id, name, unit, rate, rateDate }   rate: 1 birimin TL karşılığı, girilmediyse null
// Varlık: { id, typeId, quantity, date, note }
import * as D from './dates.js';

const $ = s => document.querySelector(s);
const fold = s => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
const tidy = s => s.trim().replace(/\s+/g, ' ');
const r2 = v => Math.round(v * 100) / 100;
const newestFirst = (a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0);
const qty = v => (+v || 0).toLocaleString('tr-TR', { maximumFractionDigits: 8 });
// Kurlarda kuruştan küçük basamaklar da anlamlı (ör. 0,2875 ₺)
const rateText = v => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 6 }).format(v);
const parseRate = s => (s === '' || !(+s > 0) ? null : +s);

const SUGGESTIONS = [
  ['Gram altın', 'gram'], ['Çeyrek altın', 'adet'], ['Cumhuriyet altını', 'adet'], ['Gümüş', 'gram'],
  ['Dolar', 'USD'], ['Euro', 'EUR'], ['Türk lirası', 'TL', 1],
];

/** Türleri miktar ve değerleriyle toplar. Değeri yüksek olan önce, kuru girilmemişler sonda. */
export function summarize(types, assets) {
  const groups = types.map(t => {
    const rows = assets.filter(a => a.typeId === t.id).sort(newestFirst);
    const quantity = +rows.reduce((s, a) => s + (+a.quantity || 0), 0).toFixed(8); // 0,1 + 0,2 kalıntısı görünmesin
    return { type: t, rows, quantity, value: t.rate == null ? null : r2(quantity * t.rate) };
  }).sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.type.name.localeCompare(b.type.name, 'tr'));
  return {
    groups,
    total: r2(groups.reduce((s, g) => s + (g.value || 0), 0)),
    missing: groups.filter(g => g.rows.length && g.value == null).length,
  };
}

/** deps: { save(store, row), remove(store, id), reload(), money, esc, toast, uid } */
export function createAssets(deps) {
  const { money, esc, toast } = deps;
  let types = [], assets = [];
  const openTypes = new Set(); // yeniden çizimde açık kalan türler
  const typeOf = id => types.find(t => t.id === id);
  const byName = () => [...types].sort((a, b) => a.name.localeCompare(b.name, 'tr'));

  function render() {
    const { groups, total, missing } = summarize(types, assets);
    $('#assetBody').classList.toggle('hidden', !types.length);
    $('#assetEmpty').classList.toggle('hidden', !!types.length);
    $('#ratesBtn').classList.toggle('hidden', !types.length);
    $('#assetTotal').textContent = money(total);
    $('#assetTotalNote').textContent = missing ? `${missing} türün kuru girilmediği için toplama katılmadı` : '';
    $('#assetList').innerHTML = groups.map(({ type: t, rows, quantity, value }) => {
      const pct = total && value ? value / total * 100 : 0;
      const rate = t.rate == null ? 'kur girilmedi' : `1 ${esc(t.unit)} = ${rateText(t.rate)}${t.rateDate ? ` (${D.human(t.rateDate)})` : ''}`;
      return `<li><details data-type="${esc(t.id)}" ${openTypes.has(t.id) ? 'open' : ''}>
        <summary class="fc-row"><span class="fc-month">${esc(t.name)}</span><span class="fc-sum${value == null ? ' pending' : ''}">${value == null ? 'Kur bekleniyor' : money(value)}</span>
          <span class="fc-note">${qty(quantity)} ${esc(t.unit)}, ${rate}${pct ? `, payı %${pct.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : ''}
            <span class="track" aria-hidden="true"><span class="fill" style="width:${pct.toFixed(1)}%"></span></span></span></summary>
        <ul class="item-rows">${rows.map(a => `<li><button data-asset="${esc(a.id)}"><span>${D.human(a.date)}</span><span class="muted">${esc(a.note)}</span><span class="fc-amt">${qty(a.quantity)} ${esc(t.unit)}</span></button></li>`).join('')}</ul>
        <div class="type-actions"><button class="link" data-add-to="${esc(t.id)}">Bu türe ekle</button><button class="link" data-edit-type="${esc(t.id)}">Türü ve kuru düzenle</button></div>
      </details></li>`;
    }).join('');
  }

  // ---- Varlık türü formu ----
  const tf = $('#assetTypeForm');
  let afterType = null; // yeni tür kaydedilince yapılacak iş (ör. varlık formuna dön)
  function openTypeForm(t, then = null) {
    afterType = then;
    tf.reset();
    tf.id.value = t?.id || '';
    tf.name.value = t?.name || '';
    tf.unit.value = t?.unit || '';
    tf.rate.value = t?.rate ?? '';
    $('#assetTypeFormTitle').textContent = t ? 'Türü düzenle' : 'Yeni varlık türü';
    $('#deleteAssetTypeBtn').classList.toggle('hidden', !t);
    const left = t ? [] : SUGGESTIONS.map((s, i) => [s, i]).filter(([s]) => !types.some(x => fold(x.name) === fold(s[0])));
    $('#typeChips').innerHTML = left.map(([s, i]) => `<button type="button" class="chip" data-suggest="${i}">${esc(s[0])}</button>`).join('');
    $('#typeChips').classList.toggle('hidden', !left.length);
    $('#assetTypeDialog').showModal();
  }
  $('#typeChips').addEventListener('click', e => {
    const b = e.target.closest('[data-suggest]'); if (!b) return;
    const [name, unit, rate] = SUGGESTIONS[b.dataset.suggest];
    tf.name.value = name; tf.unit.value = unit; tf.rate.value = rate ?? '';
    tf.rate.focus();
  });
  tf.addEventListener('submit', async e => {
    e.preventDefault();
    const name = tidy(tf.name.value), unit = tidy(tf.unit.value);
    if (!name || !unit) { toast('Türün adını ve birimini yaz'); return; }
    const old = typeOf(tf.id.value);
    if (types.some(t => t.id !== old?.id && fold(t.name) === fold(name))) { toast(`"${name}" adında bir tür zaten var`); return; }
    const rate = parseRate(tf.rate.value);
    const rateDate = rate == null ? null : old && old.rate === rate ? old.rateDate : D.today();
    const row = { ...(old || { id: deps.uid(), createdAt: Date.now() }), name, unit, rate, rateDate, updatedAt: Date.now() };
    const then = afterType;
    $('#assetTypeDialog').close();
    await deps.save('assetTypes', row);
    await deps.reload();
    toast('Kaydedildi');
    then?.(row.id);
  });
  $('#assetTypeCancelBtn').onclick = () => $('#assetTypeDialog').close();
  $('#deleteAssetTypeBtn').onclick = async () => {
    const t = typeOf(tf.id.value); if (!t) return;
    const rows = assets.filter(a => a.typeId === t.id);
    if (!confirm(`"${t.name}" türü${rows.length ? ` ve içindeki ${rows.length} kayıt` : ''} silinsin mi?`)) return;
    $('#assetTypeDialog').close();
    for (const a of rows) await deps.remove('assets', a.id);
    await deps.remove('assetTypes', t.id);
    await deps.reload();
    toast('Tür silindi');
  };

  // ---- Varlık formu ----
  const af = $('#assetForm');
  const NEW_TYPE = '__new__';
  let lastType = '';
  function fillTypes(selected) {
    af.typeId.innerHTML = byName().map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('') + `<option value="${NEW_TYPE}">Yeni tür tanımla…</option>`;
    af.typeId.value = selected && typeOf(selected) ? selected : byName()[0].id;
    typeChanged();
  }
  function typeChanged() {
    lastType = af.typeId.value;
    $('#assetUnit').textContent = typeOf(lastType)?.unit || '';
    showWorth();
  }
  function showWorth() {
    const t = typeOf(af.typeId.value), q = +af.quantity.value;
    $('#assetWorth').textContent = !t ? '' : t.rate == null ? 'Bu türün kuru girilmemiş; değeri kur girilince hesaplanır.'
      : `1 ${t.unit} = ${rateText(t.rate)}${q > 0 ? `, değeri ${money(r2(q * t.rate))}` : ''}`;
  }
  function openAssetForm(a, typeId) {
    if (!types.length) { openTypeForm(null, id => openAssetForm(null, id)); return; } // önce bir tür gerekir
    af.reset();
    af.id.value = a?.id || '';
    af.quantity.value = a?.quantity ?? '';
    af.date.value = a?.date || D.today();
    af.note.value = a?.note || '';
    $('#assetFormTitle').textContent = a ? 'Varlığı düzenle' : 'Yeni varlık';
    $('#deleteAssetBtn').classList.toggle('hidden', !a);
    fillTypes(a?.typeId || typeId);
    $('#assetDialog').showModal();
  }
  af.typeId.addEventListener('change', () => {
    if (af.typeId.value !== NEW_TYPE) { typeChanged(); return; }
    af.typeId.value = lastType; // vazgeçilirse önceki seçim kalsın
    openTypeForm(null, fillTypes);
  });
  af.quantity.addEventListener('input', showWorth);
  af.addEventListener('submit', async e => {
    e.preventDefault();
    const quantity = +af.quantity.value;
    if (!(quantity > 0)) { toast('Miktar sıfırdan büyük olmalı'); return; }
    const old = assets.find(a => a.id === af.id.value);
    const row = { ...(old || { id: deps.uid(), createdAt: Date.now() }), typeId: af.typeId.value, quantity,
      date: af.date.value, note: af.note.value.trim(), updatedAt: Date.now() };
    $('#assetDialog').close();
    await deps.save('assets', row);
    await deps.reload();
    toast('Kaydedildi');
  });
  $('#assetCancelBtn').onclick = () => $('#assetDialog').close();
  $('#deleteAssetBtn').onclick = async () => {
    const id = af.id.value;
    if (!id || !confirm('Bu varlık silinsin mi?')) return;
    $('#assetDialog').close();
    await deps.remove('assets', id);
    await deps.reload();
    toast('Silindi');
  };

  // ---- Kurları topluca güncelleme ----
  const rf = $('#ratesForm');
  function openRates() {
    $('#rateRows').innerHTML = byName().map(t => `
      <label class="field"><span>${esc(t.name)}, 1 ${esc(t.unit)} kaç ₺?${t.rateDate ? ` <span class="small">(son: ${D.human(t.rateDate)})</span>` : ''}</span>
        <input data-rate="${esc(t.id)}" type="number" step="any" min="0" inputmode="decimal" value="${t.rate ?? ''}"></label>`).join('');
    $('#ratesDialog').showModal();
  }
  rf.addEventListener('submit', async e => {
    e.preventDefault();
    const inputs = [...rf.querySelectorAll('[data-rate]')].filter(i => i.value !== i.defaultValue); // yalnızca değişenler
    $('#ratesDialog').close();
    for (const i of inputs) {
      const t = typeOf(i.dataset.rate); if (!t) continue;
      const rate = parseRate(i.value);
      await deps.save('assetTypes', { ...t, rate, rateDate: rate == null ? null : D.today(), updatedAt: Date.now() });
    }
    await deps.reload();
    toast(inputs.length ? 'Kurlar güncellendi' : 'Değişen kur yok');
  });
  $('#ratesCancelBtn').onclick = () => $('#ratesDialog').close();

  $('#assetList').addEventListener('click', e => {
    const b = e.target.closest('[data-asset],[data-add-to],[data-edit-type]'); if (!b) return;
    if (b.dataset.asset) openAssetForm(assets.find(a => a.id === b.dataset.asset));
    else if (b.dataset.addTo) openAssetForm(null, b.dataset.addTo);
    else openTypeForm(typeOf(b.dataset.editType));
  });
  $('#assetList').addEventListener('toggle', e => {
    const k = e.target.dataset?.type; if (k != null) openTypes[e.target.open ? 'add' : 'delete'](k);
  }, true);
  $('#newAssetBtn').onclick = () => openAssetForm(null);
  $('#ratesBtn').onclick = openRates;
  $('#newTypeBtn').onclick = () => openTypeForm(null);

  return {
    setData(t, a) { types = t; assets = a; render(); },
    newAsset: () => openAssetForm(null),
  };
}
