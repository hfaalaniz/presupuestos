// Pantalla Nube: bajar, subir y restaurar respaldos entre esta PC y la nube.
// Sólo aparece en la copia local (npm run dev con NUBE_URL en .dev.vars).
import { api } from './api.js';
import { $, dateTime, esc, openDialog, passField, wireEyes } from './ui.js';

const lines = (txt) => `<ul class="nube-res">${String(txt || '').split('\n').filter(Boolean)
  .map((l) => `<li${l.startsWith('ATENCIÓN') ? ' class="warn"' : ''}>${esc(l)}</li>`).join('')}</ul>`;

/** Confirmación con el resumen de los cambios. Devuelve true si el usuario acepta. */
function confirmChanges(title, intro, resumen, note, okLabel, danger) {
  const html = `<div class="dlg"><h2>${esc(title)}</h2><p>${esc(intro)}</p>${lines(resumen)}
    ${note ? `<p class="small">${esc(note)}</p>` : ''}
    <div class="dlg-btns"><button type="button" class="btn" data-no>Cancelar</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button></div></div>`;
  return openDialog(html, (dlg, close) => {
    $('[data-no]', dlg).onclick = () => close(false);
    $('[data-ok]', dlg).onclick = () => close(true);
  });
}

function stateHtml(st) {
  if (st.iguales) {
    return `<p><strong>La copia de esta PC y la nube están iguales.</strong></p>
      ${st.baseAt ? `<p class="small">Última sincronización: ${esc(dateTime(st.baseAt))}.</p>` : ''}`;
  }
  if (!st.conBase) {
    return `<p><strong>Las dos copias son distintas y todavía no hay una sincronización registrada desde la app.</strong></p>
      <p class="small">Para empezar, bajá la copia de la nube. Así cambiaría esta PC:</p>${lines(st.alBajar)}`;
  }
  const when = st.baseAt ? ` (${esc(dateTime(st.baseAt))})` : '';
  let out = '';
  if (st.nubeCambio) {
    out += `<p><strong>La nube cambió desde la última sincronización${when}:</strong></p>${lines(st.cambiosNube)}`;
    out += st.localCambio
      ? '<p class="alert">También cambió esta PC. No se puede subir sin pisar lo de la nube: anotá tus cambios, bajá y volvé a hacerlos.</p>'
      : '<p class="small">Bajá para traer esos cambios a esta PC.</p>';
  } else {
    out += `<p><strong>Hay cambios en esta PC sin subir.</strong> Al subir, la nube cambia así:</p>${lines(st.alSubir)}`;
  }
  return out;
}

function backupsHtml(list, donde, titulo) {
  const rows = list.map((b) => `<tr><td>n.º ${esc(b.id)}</td><td>${esc(dateTime(b.created_at))}</td><td>${esc(b.motivo)}</td>
    <td>${esc(b.catalog_n)} ítems, ${esc(b.budgets_n)} presupuestos</td>
    <td class="r-al"><button type="button" class="btn" data-rest="${esc(donde)}" data-id="${esc(b.id)}">Restaurar</button></td></tr>`).join('');
  return `<h3>${esc(titulo)}</h3>${list.length
    ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Respaldo</th><th>Fecha</th><th>Motivo</th><th>Contenido</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
    : '<p class="small">Todavía no hay respaldos.</p>'}`;
}

export async function showNube(app) {
  let st = null, busy = false, backups = null;
  const say = (t, err) => { const m = $('#msg'); if (m) { m.textContent = t; m.classList.toggle('err', !!err); } };

  const paint = () => {
    let body;
    if (!st.conectado) {
      body = `<form class="nube-box" id="n-form" novalidate>
        <p>Para bajar o subir, conectate con la nube (<strong>${esc(st.nube)}</strong>) con la contraseña de tu cuenta allá, <strong>${esc(st.cuenta)}</strong>. La sesión queda guardada en esta PC hasta que la cierres o venza.</p>
        ${st.nota ? `<p class="alert">${esc(st.nota)}</p>` : ''}
        ${passField('n-pass', 'Contraseña de la nube', 'current-password')}
        <div class="row-btns"><button class="btn primary" id="n-con">Conectar</button></div></form>`;
    } else {
      const canUp = st.conBase && !st.iguales && !st.nubeCambio;
      const riskyDown = !st.iguales && (st.localCambio || !st.conBase);
      body = `<div class="nube-box">
        <p class="small">Conectado a <strong>${esc(st.nube)}</strong> como ${esc(st.cuenta)}. <button type="button" class="btn" id="n-off">Desconectar</button></p>
        ${stateHtml(st)}
        <div class="row-btns">
          <button type="button" class="btn ${riskyDown ? 'danger' : st.iguales ? '' : 'primary'}" id="n-down" ${st.iguales ? 'disabled' : ''}>Bajar de la nube</button>
          <button type="button" class="btn ${canUp ? 'primary' : ''}" id="n-up" ${canUp ? '' : 'disabled'}>Subir a la nube</button>
          <button type="button" class="btn" id="n-bk">${backups ? 'Actualizar respaldos' : 'Ver respaldos'}</button>
        </div></div>
        ${backups ? `<div class="nube-box" id="n-bks">${backupsHtml(backups.nube, 'nube', 'Respaldos en la nube (antes de cada subida o restauración)')}
          ${backupsHtml(backups.local, 'local', 'Respaldos en esta PC (antes de cada bajada o restauración)')}</div>` : ''}`;
    }
    app.innerHTML = `<div class="bar"><div class="bar-in"><a class="btn" href="#/">← Presupuestos</a><span class="spacer"></span><span class="who">Nube</span><p class="msg" id="msg" role="status" aria-live="polite"></p></div></div>
      <div class="wrap"><div class="list nube"><div class="list-head"><h1>Sincronizar con la nube</h1></div>${body}</div></div>`;
    wireEyes(app);
    if (!st.conectado) $('#n-pass').focus();
  };
  const refresh = async () => { st = await api('nube/estado'); paint(); };
  /** Corre una acción con los botones bloqueados; después vuelve a mirar el estado. */
  const run = async (fn) => {
    if (busy) return;
    busy = true;
    app.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    let msg = null, err = false;
    try { msg = await fn(); } catch (e) { msg = e.message; err = true; }
    try {
      st = await api('nube/estado');
      if (backups && st.conectado) backups = await api('nube/respaldos');
      if (!st.conectado) backups = null;
    } catch (e) { if (!err) { msg = e.message; err = true; } }
    busy = false;
    paint();
    if (msg) say(msg, err);
  };

  await refresh();

  app.onsubmit = (e) => {
    if (e.target.id !== 'n-form') return;
    e.preventDefault();
    const password = $('#n-pass').value;
    if (!password) { say('Escribí la contraseña de la nube.', true); return; }
    run(async () => { await api('nube/conectar', { method: 'POST', body: { password } }); return 'Conectado con la nube.'; });
  };
  app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b || busy) return;
    if (b.id === 'n-off') {
      run(async () => { await api('nube/desconectar', { method: 'POST' }); return 'Sesión de la nube cerrada.'; });
    } else if (b.id === 'n-down') {
      const risky = st.localCambio || !st.conBase;
      const ok = await confirmChanges('Bajar de la nube', 'La copia de esta PC queda igual a la nube. Así cambia esta PC:', st.alBajar,
        `${risky ? 'Lo que cambiaste en esta PC y no subiste se pierde. ' : ''}Antes se guarda un respaldo de esta PC, que podés restaurar desde Respaldos.`,
        'Bajar', risky);
      if (!ok) return;
      const shown = { huellaNube: st.huellaNube, huellaLocal: st.huellaLocal };
      run(async () => {
        const r = await api('nube/bajar', { method: 'POST', body: shown });
        return r.status === 'nada' ? 'Ya estaban iguales: no cambió nada.' : `Listo: esta PC quedó igual a la nube. Respaldo de cómo estaba: n.º ${r.backup} en esta PC.`;
      });
    } else if (b.id === 'n-up') {
      const ok = await confirmChanges('Subir a la nube', 'La nube queda igual a esta PC. Así cambia la nube:', st.alSubir,
        `${st.enlacesRotos ? 'Los enlaces marcados con ATENCIÓN dejan de funcionar para el cliente. ' : ''}Antes se guarda un respaldo de la nube, que podés restaurar desde Respaldos.`,
        'Subir', st.enlacesRotos > 0);
      if (!ok) return;
      const shown = { huellaNube: st.huellaNube, huellaLocal: st.huellaLocal };
      run(async () => {
        const r = await api('nube/subir', { method: 'POST', body: shown });
        return r.status === 'nada' ? 'Ya estaban iguales: no cambió nada.' : `Listo: la nube quedó igual a esta PC. Respaldo de cómo estaba: n.º ${r.backup} en la nube.`;
      });
    } else if (b.id === 'n-bk') {
      run(async () => { backups = await api('nube/respaldos'); return null; });
    } else if (b.dataset.rest) {
      const donde = b.dataset.rest, id = b.dataset.id, lugar = donde === 'nube' ? 'la nube' : 'esta PC';
      let p;
      try { p = await api(`nube/respaldos/${donde}/${id}`); } catch (ex) { say(ex.message, true); return; }
      if (p.iguales) { say(`${lugar === 'la nube' ? 'La nube' : 'Esta PC'} ya está igual al respaldo n.º ${id}.`); return; }
      const ok = await confirmChanges(`Restaurar el respaldo n.º ${id}`, `${lugar === 'la nube' ? 'La nube vuelve' : 'Esta PC vuelve'} a como estaba el ${dateTime(p.created_at)} (${p.motivo.toLowerCase()}). Así cambia:`,
        p.resumen, 'Antes se guarda un respaldo de cómo está ahora.', 'Restaurar', true);
      if (!ok) return;
      run(async () => {
        const r = await api('nube/restaurar', { method: 'POST', body: { donde, id: Number(id), huella: p.huella } });
        return `Listo: ${lugar} volvió al respaldo n.º ${id}. Respaldo de cómo estaba: n.º ${r.backup}.`
          + (donde === 'nube' ? ' Ahora la nube es distinta a esta PC: si querés lo mismo acá, bajá.' : '');
      });
    }
  };
}

export function leaveNube(app) { app.onclick = null; app.onsubmit = null; }
