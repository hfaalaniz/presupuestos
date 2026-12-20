// SQL que deja el catálogo y los presupuestos de un usuario local iguales a los de la nube.
// Se separa de db-bajar.mjs para probarlo sin wrangler.
export const TABLES = {
  catalog: ['id', 'producto', 'seccion', 'd', 'x', 'u', 'p', 'orden', 'created_at', 'updated_at'],
  budgets: ['id', 'numero', 'cliente', 'titulo', 'total', 'sin_precio', 'data', 'version', 'share_token', 'shared_data', 'shared_at', 'created_at', 'updated_at'],
};

export function sqlValue(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`Número inválido: ${v}`);
    return String(v);
  }
  if (typeof v === 'string') return `'${v.replace(/'/g, "''")}'`;
  throw new Error(`Valor de tipo ${typeof v} no soportado.`);
}

/** rows: {catalog: [...], budgets: [...]} leídos de la nube; userId: el id del usuario LOCAL. */
export function buildLocalSql(rows, userId) {
  const uid = sqlValue(userId);
  const out = [];
  for (const t of Object.keys(TABLES)) out.push(`DELETE FROM ${t} WHERE user_id = ${uid};`);
  for (const [t, cols] of Object.entries(TABLES)) {
    for (const r of rows[t] || []) {
      out.push(`INSERT INTO ${t} (user_id, ${cols.join(', ')}) VALUES (${uid}, ${cols.map((c) => sqlValue(r[c])).join(', ')});`);
    }
  }
  return out.join('\n') + '\n';
}

/** Forma comparable de las filas (sin user_id), para verificar que las dos bases quedaron iguales. */
export function fingerprint(rows) {
  return JSON.stringify(Object.entries(TABLES).map(([t, cols]) =>
    [...(rows[t] || [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((r) => cols.map((c) => r[c] ?? null))));
}
