// db:bajar: el SQL que deja la copia local igual a la nube, probado en SQLite en memoria.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { TABLES, buildLocalSql, fingerprint, sqlValue } from '../scripts/db-bajar-sql.mjs';

const MIG = new URL('../migrations/', import.meta.url);
function localDb() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIG).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(f, MIG), 'utf8'));
  for (const u of ['yo', 'otro']) db.prepare('INSERT INTO users (id, email, name, pass_hash, pass_salt, iterations, created_at) VALUES (?, ?, ?, ?, ?, ?, 1)').run(u, `${u}@x.com`, u, 'h', 's', 1);
  const cat = db.prepare('INSERT INTO catalog (id, user_id, d, p, orden, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1)');
  cat.run('c-viejo', 'yo', 'Viejo sin precio', '', 1);
  cat.run('c-ajeno', 'otro', 'De otro usuario', '7', 1);
  const bud = db.prepare("INSERT INTO budgets (id, user_id, data, created_at, updated_at) VALUES (?, ?, '{}', 1, 1)");
  bud.run('b-viejo', 'yo'); bud.run('b-ajeno', 'otro');
  return db;
}
const read = (db, uid) => Object.fromEntries(Object.entries(TABLES).map(([t, cols]) => [t, db.prepare(`SELECT ${cols.join(', ')} FROM ${t} WHERE user_id = ?`).all(uid).map((r) => ({ ...r }))]));

// Lo que vendría de la nube: textos difíciles a propósito.
const NUBE = {
  catalog: [
    { id: 'c1', producto: 'LoRa Bombas', seccion: 'Equipos', d: 'Mástil o torre para antena', x: "Altura 'según' estudio; 4–20 mA, 16 mm²", u: 'u', p: '2000', orden: 1, created_at: 1734650000000, updated_at: 1734650100000 },
    { id: 'c2', producto: 'Trapezoide', seccion: 'Servicios', d: 'Ensayo\nen banco', x: '', u: 'h', p: '', orden: 2, created_at: 1734650000000, updated_at: 1734650000000 },
  ],
  budgets: [
    { id: 'b1', numero: 'P-2026-001', cliente: 'Cliente "SA"', titulo: 'Bombas; pozo 3', total: 2855.6, sin_precio: 1, data: JSON.stringify({ items: [{ d: "a'b;c\nd", p: '30' }] }), version: 4, share_token: 'ab'.repeat(32), shared_data: '{"x":1}', shared_at: 1734650200000, created_at: 1734650000000, updated_at: 1734650300000 },
    { id: 'b2', numero: '', cliente: '', titulo: '', total: 0, sin_precio: 0, data: '{}', version: 1, share_token: null, shared_data: null, shared_at: null, created_at: 1734650000000, updated_at: 1734650000000 },
  ],
};

test('deja el catálogo y los presupuestos del usuario iguales a la nube', () => {
  const db = localDb();
  db.exec(buildLocalSql(NUBE, 'yo'));
  const mine = read(db, 'yo');
  assert.equal(fingerprint(mine), fingerprint(NUBE));
  assert.deepEqual(mine.catalog.map((c) => c.id).sort(), ['c1', 'c2'], 'lo viejo se fue');
  assert.deepEqual(mine.budgets.map((b) => b.id).sort(), ['b1', 'b2']);
  assert.equal(mine.budgets.find((b) => b.id === 'b1').total, 2855.6);
  assert.equal(mine.budgets.find((b) => b.id === 'b2').share_token, null);
});
test('no toca los datos de otros usuarios ni la cuenta', () => {
  const db = localDb();
  db.exec(buildLocalSql(NUBE, 'yo'));
  const otro = read(db, 'otro');
  assert.deepEqual([otro.catalog.map((c) => c.id), otro.budgets.map((b) => b.id)], [['c-ajeno'], ['b-ajeno']]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n, 2);
  assert.equal(db.prepare("SELECT pass_hash FROM users WHERE id = 'yo'").get().pass_hash, 'h');
});
test('repetirlo da el mismo resultado', () => {
  const db = localDb();
  db.exec(buildLocalSql(NUBE, 'yo'));
  db.exec(buildLocalSql(NUBE, 'yo'));
  assert.equal(fingerprint(read(db, 'yo')), fingerprint(NUBE));
});
test('con la nube vacía, la copia local queda vacía', () => {
  const db = localDb();
  db.exec(buildLocalSql({ catalog: [], budgets: [] }, 'yo'));
  assert.deepEqual(read(db, 'yo'), { catalog: [], budgets: [] });
  assert.equal(read(db, 'otro').catalog.length, 1);
});
test('la huella ve cualquier diferencia y no depende del orden', () => {
  const copy = structuredClone(NUBE);
  assert.equal(fingerprint({ catalog: [...copy.catalog].reverse(), budgets: copy.budgets }), fingerprint(NUBE));
  copy.catalog[0].p = '2001';
  assert.notEqual(fingerprint(copy), fingerprint(NUBE));
});
test('copia todas las columnas del esquema, salvo user_id', () => {
  const db = localDb();
  for (const [t, cols] of Object.entries(TABLES)) {
    const schema = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).filter((n) => n !== 'user_id');
    assert.deepEqual([...cols].sort(), schema.sort(), `columnas de ${t}`);
  }
});
test('un registro más grande que el tope de D1 no se copia, y no se copia nada', () => {
  const big = structuredClone(NUBE);
  big.budgets[1].data = 'x'.repeat(100000);
  assert.throws(() => buildLocalSql(big, 'yo'), /b2 de budgets es demasiado grande/);
  const ok = structuredClone(NUBE);
  ok.budgets[1].data = 'x'.repeat(99000);
  assert.doesNotThrow(() => buildLocalSql(ok, 'yo'));
});
test('valores SQL', () => {
  assert.equal(sqlValue("O'Brien"), "'O''Brien'");
  assert.equal(sqlValue(null), 'NULL');
  assert.equal(sqlValue(2.5), '2.5');
  assert.throws(() => sqlValue(NaN));
  assert.throws(() => sqlValue({}));
});
