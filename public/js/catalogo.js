// Catálogo de ítems: validación, paso a un ítem de presupuesto y agrupado para mostrar.
// Lo usan el navegador y el Worker.
const MAX = { producto: 100, seccion: 100, d: 500, x: 1000, u: 30 };

/** Devuelve el ítem normalizado o {error}. El precio es '' (a cotizar) o un número ≥ 0 en texto. */
export function checkCatalogItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'El ítem tiene un formato inválido.' };
  const out = {};
  for (const k of Object.keys(MAX)) {
    const v = raw[k] ?? '';
    if (typeof v !== 'string') return { error: 'El ítem tiene un formato inválido.' };
    out[k] = v.trim();
    if (out[k].length > MAX[k]) return { error: `El texto es demasiado largo (máximo ${MAX[k]} caracteres).` };
  }
  if (!out.d) return { error: 'Falta la descripción del ítem.' };
  const p = raw.p ?? '';
  if (typeof p !== 'string' && typeof p !== 'number') return { error: 'El precio no es válido.' };
  const ps = String(p).trim().replace(',', '.');
  if (ps !== '' && !(/^\d+(\.\d+)?$/.test(ps) && Number.isFinite(Number(ps)))) return { error: 'El precio tiene que ser un número mayor o igual a cero.' };
  out.p = ps;
  return out;
}

/** Ítem del presupuesto a partir de uno del catálogo; el detalle va en una segunda línea. */
export function toBudgetItem(c, q = '1') {
  return { d: c.x ? `${c.d}\n${c.x}` : c.d, q: String(q), u: c.u || 'u', p: c.p ?? '' };
}

/** Agrupa por producto y, dentro, por sección, respetando el orden de la lista (no ordena). */
export function groupRuns(list) {
  const out = [];
  for (const c of list) {
    let g = out[out.length - 1];
    if (!g || g.producto !== c.producto) out.push(g = { producto: c.producto, secciones: [] });
    let s = g.secciones[g.secciones.length - 1];
    if (!s || s.seccion !== c.seccion) g.secciones.push(s = { seccion: c.seccion, items: [] });
    s.items.push(c);
  }
  return out;
}
