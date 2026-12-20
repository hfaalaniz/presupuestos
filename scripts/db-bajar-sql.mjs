// SQL que deja el catálogo y los presupuestos de un usuario de una base iguales a los de la otra.
// Lo usan db:bajar (nube a local), db:subir y db:restaurar (a la nube). Sin wrangler, para probarlo.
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

// Tope de D1 para una sentencia SQL.
export const MAX_STATEMENT = 100000;

/** rows: {catalog: [...], budgets: [...]} de la base de origen; userId: el id del usuario en la de DESTINO. */
export function buildLocalSql(rows, userId) {
  const uid = sqlValue(userId);
  const out = [];
  for (const t of Object.keys(TABLES)) out.push(`DELETE FROM ${t} WHERE user_id = ${uid};`);
  for (const [t, cols] of Object.entries(TABLES)) {
    for (const r of rows[t] || []) {
      const st = `INSERT INTO ${t} (user_id, ${cols.join(', ')}) VALUES (${uid}, ${cols.map((c) => sqlValue(r[c])).join(', ')});`;
      if (new TextEncoder().encode(st).length > MAX_STATEMENT) {
        throw new Error(`El registro ${r.id} de ${t} es demasiado grande para copiarlo (más de ${MAX_STATEMENT} bytes): no se copió nada.`);
      }
      out.push(st);
    }
  }
  return out.join('\n') + '\n';
}

/** Forma comparable de las filas (sin user_id), para verificar que las dos bases quedaron iguales. */
export function fingerprint(rows) {
  return JSON.stringify(Object.entries(TABLES).map(([t, cols]) =>
    [...(rows[t] || [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((r) => cols.map((c) => r[c] ?? null))));
}
