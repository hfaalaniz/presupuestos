// Pantalla Catálogo y selector de ítems para el editor.
import { api } from './api.js';
import { money, isNum } from './calc.js';
import { groupRuns, toBudgetItem } from './catalogo.js';
import { $, ask, esc, openDialog } from './ui.js';

const priceTxt = (p) => (isNum(p) ? `USD ${money(Number(p))}` : 'A cotizar');
const FIELDS = ['d', 'x', 'u', 'p'];

/* ---------- Pantalla Catálogo ---------- */
function rowHtml(c) {
  return `<div class="cat-r" data-id="${esc(c.id)}">
    <textarea rows="1" data-f="d" aria-label="Descripción">${esc(c.d)}</textarea>
    <textarea rows="1" data-f="x" placeholder="Detalle (opcional)" aria-label="Detalle de ${esc(c.d)}">${esc(c.x)}</textarea>
    <input data-f="u" value="${esc(c.u)}" aria-label="Unidad de ${esc(c.d)}">
    <input data-f="p" value="${esc(c.p)}" type="number" min="0" step="any" placeholder="A cotizar" class="${isNum(c.p) ? '' : 'pend'}" aria-label="Precio unitario en USD de ${esc(c.d)}">
    <button type="button" class="x" data-del aria-label="Quitar ${esc(c.d)} del catálogo" title="Quitar">×</button></div>`;
}
function groupsHtml(items) {
  return groupRuns(items).map((g) => `<section class="cat-g"><h2>${esc(g.producto || 'Sin producto')}</h2>
    ${g.secciones.map((s) => `${s.seccion ? `<h3>${esc(s.seccion)}</h3>` : ''}
      <div class="cat-r hd"><span>Descripción</span><span>Detalle</span><span>Unidad</span><span class="num">Precio unit. (USD)</span><span></span></div>
      ${s.items.map(rowHtml).join('')}`).join('')}</section>`).join('');
}
function addFormHtml(items) {
  const opts = (k) => [...new Set(items.map((c) => c[k]).filter(Boolean))].map((v) => `<option value="${esc(v)}">`).join('');
  return `<form class="cat-add" id="cat-add" novalidate><h2>Agregar un ítem</h2><div class="kv">
    <label class="field"><span>Producto</span><input id="a-producto" list="dl-producto" placeholder="Ej.: LoRa Bombas"></label>
    <label class="field"><span>Sección</span><input id="a-seccion" list="dl-seccion" placeholder="Ej.: Equipos"></label>
    <label class="field wide"><span>Descripción</span><input id="a-d" required></label>
    <label class="field wide"><span>Detalle (opcional)</span><input id="a-x"></label>
    <label class="field"><span>Unidad</span><input id="a-u" value="u"></label>
    <label class="field"><span>Precio unitario (USD)</span><input id="a-p" type="number" min="0" step="any" placeholder="A cotizar"></label>
    </div><datalist id="dl-producto">${opts('producto')}</datalist><datalist id="dl-seccion">${opts('seccion')}</datalist>
    <div class="row-btns"><button class="btn primary" id="a-go">Agregar al catálogo</button></div></form>`;
}
function grow(t) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; }

export async function showCatalog(app) {
  let items = (await api('catalog')).items;
  const say = (t, err) => { const m = $('#msg'); if (m) { m.textContent = t; m.classList.toggle('err', !!err); } };
  const paint = () => {
    const body = items.length
      ? `<p class="small">Precios unitarios en dólares (USD). Un ítem sin precio entra al presupuesto como «A cotizar». Los cambios se guardan solos y no modifican los presupuestos ya armados.</p>${groupsHtml(items)}`
      : `<div class="empty"><h2>El catálogo está vacío</h2><p>Podés cargar los ítems de LoRa Bombas y de Trapezoide, sin precios, y completarlos acá. También podés agregar ítems sueltos más abajo.</p><div class="row-btns"><button type="button" class="btn primary" id="seed">Cargar los ítems de LoRa Bombas y Trapezoide</button></div></div>`;
    app.innerHTML = `<div class="bar"><div class="bar-in"><a class="btn" href="#/">← Presupuestos</a><span class="spacer"></span><span class="who">Catálogo</span><p class="msg" id="msg" role="status" aria-live="polite"></p></div></div>
      <div class="wrap"><div class="list cat"><div class="list-head"><h1>Catálogo</h1></div>${body}${addFormHtml(items)}</div></div>`;
    app.querySelectorAll('.cat-r textarea').forEach(grow);
  };
  paint();

  app.oninput = (e) => { if (e.target.matches('.cat-r textarea')) grow(e.target); };
  app.onchange = async (e) => {
    const row = e.target.closest('.cat-r[data-id]');
    if (!row) return;
    const c = items.find((i) => i.id === row.dataset.id);
    const next = { ...c };
    FIELDS.forEach((f) => { next[f] = row.querySelector(`[data-f="${f}"]`).value; });
    try {
      const r = await api(`catalog/${c.id}`, { method: 'PUT', body: { item: next } });
      Object.assign(c, r.item);
      const p = row.querySelector('[data-f="p"]');
      p.value = c.p; p.classList.toggle('pend', !isNum(c.p));
      say(`Guardado: ${c.d}.`);
    } catch (ex) { say(ex.message, true); e.target.focus(); }
  };
  app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'seed') {
      b.disabled = true;
      try {
        const r = await api('catalog/cargar-base', { method: 'POST' });
        items = (await api('catalog')).items; paint();
        say(`Cargué ${r.added} ítems. Completá los precios.`);
      } catch (ex) { b.disabled = false; say(ex.message, true); }
      return;
    }
    if (b.hasAttribute('data-del')) {
      const c = items.find((i) => i.id === b.closest('.cat-r').dataset.id);
      const ok = await ask('Quitar del catálogo', `Se quitará «${c.d}» del catálogo. Los presupuestos que ya lo usan no cambian.`, [{ label: 'Cancelar', value: false }, { label: 'Quitar', value: true, cls: 'danger' }]);
      if (!ok) return;
      try { await api(`catalog/${c.id}`, { method: 'DELETE' }); items = items.filter((i) => i !== c); paint(); say(`Quité ${c.d}.`); }
      catch (ex) { say(ex.message, true); }
    }
  };
  app.onsubmit = async (e) => {
    if (e.target.id !== 'cat-add') return;
    e.preventDefault();
    const v = (k) => $(`#a-${k}`).value;
    const item = { producto: v('producto'), seccion: v('seccion'), d: v('d'), x: v('x'), u: v('u'), p: v('p') };
    if (!item.d.trim()) { say('Falta la descripción del ítem.', true); $('#a-d').focus(); return; }
    try {
      const r = await api('catalog', { method: 'POST', body: { item } });
      items.push(r.item); paint(); say(`Agregué ${r.item.d}.`);
    } catch (ex) { say(ex.message, true); }
  };
}
/** Suelta los manejadores de la pantalla al salir de ella. */
export function leaveCatalog(app) { app.oninput = app.onchange = app.onclick = app.onsubmit = null; }

/* ---------- Selector para el editor ---------- */
/** Abre el catálogo en un diálogo y devuelve los ítems de presupuesto elegidos (o null). */
export async function pickFromCatalog() {
  const { items } = await api('catalog');
  if (!items.length) {
    await ask('El catálogo está vacío', 'Cargá los ítems desde Catálogo, en la lista de presupuestos.', [{ label: 'Entendido', value: true, cls: 'primary' }]);
    return null;
  }
  const list = groupRuns(items).map((g) => `<div class="pick-g" data-g><h3>${esc(g.producto || 'Sin producto')}</h3>
    ${g.secciones.map((s) => `<div data-s>${s.seccion ? `<p class="pick-s">${esc(s.seccion)}</p>` : ''}${s.items.map((c) => `<div class="pick-r" data-id="${esc(c.id)}" data-text="${esc(`${c.producto} ${c.seccion} ${c.d} ${c.x}`.toLowerCase())}">
      <input type="checkbox" id="pk-${esc(c.id)}">
      <label for="pk-${esc(c.id)}"><b>${esc(c.d)}</b>${c.x ? `<small>${esc(c.x)}</small>` : ''}<small class="${isNum(c.p) ? '' : 'pend'}">${esc(priceTxt(c.p))} por ${esc(c.u)}</small></label>
      <input type="number" min="0" step="any" value="1" data-q aria-label="Cantidad de ${esc(c.d)}"></div>`).join('')}</div>`).join('')}</div>`).join('');
  return openDialog(`<form class="dlg pick" novalidate><h2>Agregar desde el catálogo</h2>
    <input class="search" type="search" id="pk-q" placeholder="Buscar en el catálogo" aria-label="Buscar en el catálogo">
    <div class="pick-list">${list}</div>
    <p class="alert" id="pk-err" role="alert"></p>
    <div class="dlg-btns"><span class="small" id="pk-n">Ningún ítem elegido</span><span class="spacer"></span><button type="button" class="btn" id="pk-cancel">Cancelar</button><button class="btn primary" id="pk-go" disabled>Agregar</button></div></form>`, (dlg, close) => {
    const n = $('#pk-n', dlg), go = $('#pk-go', dlg);
    const chosen = () => [...dlg.querySelectorAll('.pick-r')].filter((r) => r.querySelector('[type=checkbox]').checked);
    const count = () => {
      const k = chosen().length;
      n.textContent = k ? `${k} ${k === 1 ? 'ítem elegido' : 'ítems elegidos'}` : 'Ningún ítem elegido';
      go.disabled = !k; go.textContent = k ? `Agregar ${k}` : 'Agregar';
    };
    dlg.querySelector('.pick').onchange = count;
    $('#pk-q', dlg).oninput = (e) => {
      const t = e.target.value.trim().toLowerCase();
      dlg.querySelectorAll('.pick-r').forEach((r) => { r.hidden = !!t && !r.dataset.text.includes(t); });
      dlg.querySelectorAll('[data-s]').forEach((s) => { s.hidden = !s.querySelector('.pick-r:not([hidden])'); });
      dlg.querySelectorAll('[data-g]').forEach((g) => { g.hidden = !g.querySelector('.pick-r:not([hidden])'); });
    };
    $('#pk-cancel', dlg).onclick = () => close(null);
    $('.pick', dlg).onsubmit = (e) => {
      e.preventDefault();
      const rows = chosen();
      const bad = rows.find((r) => !isNum(r.querySelector('[data-q]').value) || Number(r.querySelector('[data-q]').value) < 0);
      if (bad) { $('#pk-err', dlg).textContent = 'Revisá las cantidades: tienen que ser números mayores o iguales a cero.'; bad.querySelector('[data-q]').focus(); return; }
      close(rows.map((r) => toBudgetItem(items.find((c) => c.id === r.dataset.id), r.querySelector('[data-q]').value)));
    };
    count();
  });
}
