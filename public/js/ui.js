export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);

/** Muestra el diálogo con contenido propio. Se cierra con close(valor). */
export function openDialog(html, setup) {
  const dlg = $('#dlg');
  dlg.innerHTML = html;
  return new Promise((resolve) => {
    const close = (v) => { dlg.close(); resolve(v); };
    dlg.oncancel = (e) => { e.preventDefault(); close(undefined); };
    if (setup) setup(dlg, close);
    dlg.showModal();
  });
}
/** buttons: [{label, value, cls}] */
export function ask(title, text, buttons) {
  const btns = buttons.map((b, i) => `<button type="button" class="btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('');
  return openDialog(`<div class="dlg"><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="dlg-btns">${btns}</div></div>`, (dlg, close) => {
    dlg.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => close(buttons[+b.dataset.i].value); });
  });
}
export function fileBase(s) {
  const parts = ['Presupuesto', s.numero, s.cliente].filter((x) => String(x || '').trim()).join('_');
  return parts.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_').slice(0, 90);
}
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
/* Campo de contraseña con botón para verla u ocultarla. */
const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.8M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.9 9.9 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M3 3l18 18"/></svg>';
export function passField(id, label, autocomplete, extra = '') {
  return `<label class="field"><span>${esc(label)}</span><span class="pass"><input id="${esc(id)}" type="password" autocomplete="${esc(autocomplete)}" autocapitalize="off" spellcheck="false" required><button type="button" class="eye" data-eye="${esc(id)}" aria-label="Mostrar contraseña" aria-pressed="false">${EYE}</button></span>${extra}</label>`;
}
/** Muestra u oculta la contraseña del campo; sin argumento alterna. */
export function setShown(btn, show) {
  const input = document.getElementById(btn.dataset.eye);
  const on = show ?? input.type === 'password';
  input.type = on ? 'text' : 'password';
  btn.setAttribute('aria-pressed', String(on));
  btn.setAttribute('aria-label', on ? 'Ocultar contraseña' : 'Mostrar contraseña');
  btn.innerHTML = on ? EYE_OFF : EYE;
}
export function wireEyes(root) {
  root.querySelectorAll('[data-eye]').forEach((b) => { b.onclick = () => setShown(b); });
}
export const dateTime = (ms) => new Date(ms).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
