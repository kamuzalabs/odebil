// Projeler: tek seferlik işlerin (tadilat, inşaat, düğün…) giderleri. Düzenli ödemelerden ve aylık toplamlardan ayrıdır.
// Proje: { id, name, currency, note }   Gider: { id, projectId, item, amount, date, note }
import * as D from './dates.js';

const $ = s => document.querySelector(s);
const fold = s => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
const total = rows => Math.round(rows.reduce((t, r) => t + (+r.amount || 0), 0) * 100) / 100;
const newestFirst = (a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0);

/** Giderleri kaleme göre toplar, büyükten küçüğe. "Demir" ile "demir " aynı kalem sayılır. */
export function byItem(expenses) {
  const groups = new Map();
  for (const e of [...expenses].sort(newestFirst)) {
    const key = fold(e.item);
    if (!groups.has(key)) groups.set(key, { key, name: e.item, rows: [] });
    groups.get(key).rows.push(e);
  }
  return [...groups.values()].map(g => ({ ...g, sum: total(g.rows) })).sort((a, b) => b.sum - a.sum);
}

/** deps: { save(store, row), remove(store, id), reload(), showView(name), money, esc, dateChip, toast, uid, defaultCurrency() } */
export function createProjects(deps) {
  const { money, esc, toast } = deps;
  let projects = [], expenses = [], currentId = null;
  const openItems = new Set(); // yeniden çizimde açık kalan kalemler
  const current = () => projects.find(p => p.id === currentId);
  const of = id => expenses.filter(e => e.projectId === id);

  function render() {
    if (currentId && !current()) { // başka cihazda silinmiş olabilir
      currentId = null;
      if ($('#view-project').classList.contains('active')) deps.showView('projects');
    }
    renderList();
    renderDetail();
  }

  function renderList() {
    const rows = projects.map(p => {
      const ex = of(p.id).sort(newestFirst);
      return { p, ex, last: ex[0]?.date || D.toISO(new Date(p.createdAt || 0)) };
    }).sort((a, b) => b.last.localeCompare(a.last));
    $('#projectList').innerHTML = rows.length ? rows.map(({ p, ex }) => `
      <li><button class="proj-row" data-project="${esc(p.id)}">
        <span class="proj-name">${esc(p.name)}</span><span class="proj-sum">${money(total(ex), p.currency)}</span>
        <span class="proj-note">${ex.length ? `${ex.length} gider, son gider ${D.human(ex[0].date)}` : 'Henüz gider yok'}</span>
      </button></li>`).join('')
      : `<li class="empty">Tadilat, inşaat, düğün gibi tek seferlik işlerin giderlerini burada ayrı ayrı topla.</li>`;
  }

  function renderDetail() {
    const p = current(); if (!p) return;
    const rows = of(p.id).sort(newestFirst), sum = total(rows), items = byItem(rows);
    $('#projectName').textContent = p.name;
    $('#projectNote').textContent = p.note || '';
    $('#projectTotal').textContent = money(sum, p.currency);
    $('#projectCount').textContent = rows.length ? `${items.length} kalem, ${rows.length} gider` : '';
    $('#projectBody').classList.toggle('hidden', !rows.length);
    $('#projectEmpty').classList.toggle('hidden', !!rows.length);
    $('#projectItems').innerHTML = items.map(g => {
      const pct = sum ? g.sum / sum * 100 : 0;
      return `<li><details data-item="${esc(g.key)}" ${openItems.has(g.key) ? 'open' : ''}>
        <summary class="fc-row"><span class="fc-month">${esc(g.name)}</span><span class="fc-sum">${money(g.sum, p.currency)}</span>
          <span class="fc-note">${g.rows.length} gider, toplam içindeki payı %${pct.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}
            <span class="track" aria-hidden="true"><span class="fill" style="width:${pct.toFixed(1)}%"></span></span></span></summary>
        <ul class="item-rows">${g.rows.map(e => `<li><button data-expense="${esc(e.id)}"><span>${D.human(e.date)}</span><span class="muted">${esc(e.note)}</span><span class="fc-amt">${money(e.amount, p.currency)}</span></button></li>`).join('')}</ul>
      </details></li>`;
    }).join('');
    $('#projectExpenses').innerHTML = rows.map(e => `
      <li><button class="exp-row" data-expense="${esc(e.id)}">${deps.dateChip(e.date)}
        <span class="exp-main"><b>${esc(e.item)}</b><span class="muted small">${[D.human(e.date), e.note && esc(e.note)].filter(Boolean).join(', ')}</span></span>
        <span class="amount">${money(e.amount, p.currency)}</span></button></li>`).join('');
  }

  function open(id) {
    currentId = id; openItems.clear();
    renderDetail();
    deps.showView('project');
  }

  // ---- Proje formu ----
  const pf = $('#projectForm');
  function openProjectForm(p) {
    pf.reset();
    pf.id.value = p?.id || '';
    pf.name.value = p?.name || '';
    pf.currency.value = p?.currency || deps.defaultCurrency();
    pf.note.value = p?.note || '';
    $('#projectFormTitle').textContent = p ? 'Projeyi düzenle' : 'Yeni proje';
    $('#deleteProjectBtn').classList.toggle('hidden', !p);
    $('#projectDialog').showModal();
  }
  pf.addEventListener('submit', async e => {
    e.preventDefault();
    const name = pf.name.value.trim();
    if (!name) { toast('Projeye bir ad yaz'); return; }
    const old = projects.find(p => p.id === pf.id.value);
    const row = { ...(old || { id: deps.uid(), createdAt: Date.now() }), name, currency: pf.currency.value, note: pf.note.value.trim(), updatedAt: Date.now() };
    $('#projectDialog').close();
    await deps.save('projects', row);
    await deps.reload();
    if (!old) open(row.id);
    toast('Kaydedildi');
  });
  $('#projectCancelBtn').onclick = () => $('#projectDialog').close();
  $('#deleteProjectBtn').onclick = async () => {
    const p = projects.find(x => x.id === pf.id.value); if (!p) return;
    const rows = of(p.id);
    if (!confirm(`"${p.name}" projesi${rows.length ? ` ve içindeki ${rows.length} gider` : ''} silinsin mi?`)) return;
    $('#projectDialog').close();
    for (const e of rows) await deps.remove('expenses', e.id);
    await deps.remove('projects', p.id);
    await deps.reload();
    toast('Proje silindi');
  };

  // ---- Gider formu ----
  const ef = $('#expenseForm');
  function openExpenseForm(x) {
    const p = current(); if (!p) return;
    ef.reset();
    ef.id.value = x?.id || '';
    ef.item.value = x?.item || '';
    ef.amount.value = x?.amount ?? '';
    ef.date.value = x?.date || D.today();
    ef.note.value = x?.note || '';
    $('#expenseFormTitle').textContent = x ? 'Gideri düzenle' : 'Yeni gider';
    $('#expenseCurrency').textContent = p.currency;
    $('#deleteExpenseBtn').classList.toggle('hidden', !x);
    const names = byItem(of(p.id)).map(g => g.name);
    $('#itemChips').innerHTML = names.map(n => `<button type="button" class="chip" data-item-name="${esc(n)}">${esc(n)}</button>`).join('');
    $('#itemChips').classList.toggle('hidden', !names.length);
    markChip();
    $('#expenseDialog').showModal();
  }
  function markChip() {
    const k = fold(ef.item.value);
    for (const c of $('#itemChips').children) c.setAttribute('aria-pressed', fold(c.dataset.itemName) === k);
  }
  ef.item.addEventListener('input', markChip);
  $('#itemChips').addEventListener('click', e => {
    const b = e.target.closest('[data-item-name]'); if (!b) return;
    ef.item.value = b.dataset.itemName; markChip(); ef.amount.focus();
  });
  ef.addEventListener('submit', async e => {
    e.preventDefault();
    const item = ef.item.value.trim().replace(/\s+/g, ' ');
    if (!item) { toast('Gider kalemini yaz'); return; }
    const old = expenses.find(x => x.id === ef.id.value);
    const projectId = old?.projectId || currentId;
    // Aynı kalem farklı yazıldıysa projedeki yazımı koru (düzenlenen kaydın kendisi hariç)
    const same = byItem(of(projectId).filter(x => x.id !== old?.id)).find(g => g.key === fold(item));
    const row = { ...(old || { id: deps.uid(), createdAt: Date.now() }), projectId, item: same?.name || item,
      amount: Math.round(+ef.amount.value * 100) / 100, date: ef.date.value, note: ef.note.value.trim(), updatedAt: Date.now() };
    $('#expenseDialog').close();
    await deps.save('expenses', row);
    await deps.reload();
    toast('Kaydedildi');
  });
  $('#expenseCancelBtn').onclick = () => $('#expenseDialog').close();
  $('#deleteExpenseBtn').onclick = async () => {
    const id = ef.id.value;
    if (!id || !confirm('Bu gider silinsin mi?')) return;
    $('#expenseDialog').close();
    await deps.remove('expenses', id);
    await deps.reload();
    toast('Silindi');
  };

  $('#projectList').addEventListener('click', e => { const b = e.target.closest('[data-project]'); if (b) open(b.dataset.project); });
  $('#view-project').addEventListener('click', e => {
    const b = e.target.closest('[data-expense]'); if (b) openExpenseForm(expenses.find(x => x.id === b.dataset.expense));
  });
  $('#projectItems').addEventListener('toggle', e => {
    const k = e.target.dataset?.item; if (k != null) openItems[e.target.open ? 'add' : 'delete'](k);
  }, true);
  $('#editProjectBtn').onclick = () => openProjectForm(current());
  $('#newProjectBtn').onclick = () => openProjectForm(null);
  $('#newExpenseBtn').onclick = () => openExpenseForm(null);

  return {
    setData(p, e) { projects = p; expenses = e; render(); },
    newProject: () => openProjectForm(null),
    newExpense: () => openExpenseForm(null),
  };
}
