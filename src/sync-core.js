// Núcleo de la sincronización entre la copia local y la nube: qué tablas y columnas se copian,
// la huella para saber si dos copias son iguales, las diferencias y su resumen en castellano.
// Lo usan el Worker (pantalla Nube de la app) y los comandos db:bajar, db:subir y db:restaurar.

/** Columnas copiadas de cada tabla (todas menos user_id, que cambia de una base a otra). */
export const TABLES = {
  catalog: ['id', 'producto', 'seccion', 'd', 'x', 'u', 'p', 'orden', 'created_at', 'updated_at'],
  budgets: ['id', 'numero', 'cliente', 'titulo', 'total', 'sin_precio', 'data', 'version', 'share_token', 'shared_data', 'shared_at', 'created_at', 'updated_at'],
};

/** Forma comparable de las filas (sin user_id), para verificar que las dos bases quedaron iguales. */
export function fingerprint(rows) {
  return JSON.stringify(Object.entries(TABLES).map(([t, cols]) =>
    [...(rows[t] || [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((r) => cols.map((c) => r[c] ?? null))));
}
/** Huella corta (SHA-256 de fingerprint) para mandar y comparar sin mover todos los datos. */
export async function huella(rows) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprint(rows)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Tipo de cada columna: s texto, n número, i entero; con «?» admite NULL.
const TYPES = {
  catalog: { id: 's', producto: 's', seccion: 's', d: 's', x: 's', u: 's', p: 's', orden: 'i', created_at: 'i', updated_at: 'i' },
  budgets: {
    id: 's', numero: 's', cliente: 's', titulo: 's', total: 'n', sin_precio: 'i', data: 's', version: 'i',
    share_token: 's?', shared_data: 's?', shared_at: 'i?', created_at: 'i', updated_at: 'i',
  },
};
const okType = (v, t) => {
  if (v === null || v === undefined) return t.endsWith('?');
  if (t[0] === 's') return typeof v === 'string';
  if (t[0] === 'i') return Number.isSafeInteger(v);
  return typeof v === 'number' && Number.isFinite(v);
};
const isJson = (s) => { try { JSON.parse(s); return true; } catch { return false; } };

/** Controla un juego de filas recibido. Devuelve el texto del problema o null si está bien. */
export function checkRows(rows) {
  if (!rows || typeof rows !== 'object' || Object.keys(TABLES).some((t) => !Array.isArray(rows[t]))) {
    return 'Los datos para sincronizar tienen un formato inválido.';
  }
  for (const [t, types] of Object.entries(TYPES)) {
    const ids = new Set();
    for (const r of rows[t]) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return 'Los datos para sincronizar tienen un formato inválido.';
      for (const [c, ty] of Object.entries(types)) {
        if (!okType(r[c], ty)) return `Dato inválido en ${t}: la columna ${c} de ${String(r.id)}.`;
      }
      if (!r.id || r.id.length > 100) return `Identificador inválido en ${t}.`;
      if (ids.has(r.id)) return `Identificador repetido en ${t}: ${r.id}.`;
      ids.add(r.id);
      if (t === 'budgets') {
        if (!isJson(r.data) || (r.shared_data !== null && r.shared_data !== undefined && !isJson(r.shared_data))) {
          return `El presupuesto ${r.numero || r.id} tiene el contenido dañado.`;
        }
        if (r.share_token !== null && r.share_token !== undefined && !/^[0-9a-f]{64}$/.test(r.share_token)) {
          return `El presupuesto ${r.numero || r.id} tiene un enlace inválido.`;
        }
      }
    }
  }
  return null;
}

/** Diferencias para pasar de `from` a `to`, por id. */
export function diff(from, to) {
  const out = {};
  for (const [t, cols] of Object.entries(TABLES)) {
    const a = new Map((from[t] || []).map((r) => [r.id, r])), b = new Map((to[t] || []).map((r) => [r.id, r]));
    const same = (x, y) => cols.every((c) => (x[c] ?? null) === (y[c] ?? null));
    out[t] = {
      added: [...b.values()].filter((r) => !a.has(r.id)),
      changed: [...b.values()].filter((r) => a.has(r.id) && !same(a.get(r.id), r)).map((r) => ({ from: a.get(r.id), to: r })),
      deleted: [...a.values()].filter((r) => !b.has(r.id)),
    };
  }
  // Enlaces de clientes que dejarían de funcionar: presupuesto borrado, o con el enlace quitado o cambiado.
  out.brokenLinks = [
    ...out.budgets.deleted.filter((r) => r.share_token),
    ...out.budgets.changed.filter((c) => c.from.share_token && c.from.share_token !== c.to.share_token).map((c) => c.from),
  ];
  return out;
}
export const isEmpty = (d) => Object.keys(TABLES).every((t) => !d[t].added.length && !d[t].changed.length && !d[t].deleted.length);

const label = { catalog: (r) => r.d, budgets: (r) => [r.numero, r.titulo || r.cliente].filter(Boolean).join(' · ') || 'Sin título' };
const names = (t, list) => {
  const n = list.map(label[t]);
  return n.length > 8 ? `${n.slice(0, 8).join('; ')}; y ${n.length - 8} más` : n.join('; ');
};
/** Resumen en castellano de un diff. */
export function describe(d) {
  const lines = [];
  for (const [t, title] of [['catalog', 'Catálogo'], ['budgets', 'Presupuestos']]) {
    const x = d[t];
    const parts = [];
    if (x.added.length) parts.push(`${x.added.length} nuevos (${names(t, x.added)})`);
    if (x.changed.length) parts.push(`${x.changed.length} cambiados (${names(t, x.changed.map((c) => c.to))})`);
    if (x.deleted.length) parts.push(`${x.deleted.length} quitados (${names(t, x.deleted)})`);
    lines.push(`${title}: ${parts.length ? parts.join(', ') : 'sin cambios'}.`);
  }
  if (d.brokenLinks.length) {
    lines.push(`ATENCIÓN: dejarían de funcionar los enlaces enviados al cliente de: ${names('budgets', d.brokenLinks)}.`);
  }
  return lines.join('\n');
}
