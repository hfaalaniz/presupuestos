// db:bajar, db:subir y db:restaurar con dos bases SQLite en memoria haciendo de local y nube.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fingerprint } from '../scripts/db-bajar-sql.mjs';
import { SyncError, bajar, describe, diff, readAll, restaurar, subir } from '../scripts/sync.mjs';
import { createStore } from '../scripts/sync-store.mjs';

const MIG = new URL('../migrations/', import.meta.url);
const YO = 'yo@ejemplo.com';
function db(users) {
  const d = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIG).filter((n) => n.endsWith('.sql')).sort()) d.exec(readFileSync(new URL(f, MIG), 'utf8'));
  for (const [id, mail] of users) d.prepare("INSERT INTO users (id, email, name, pass_hash, pass_salt, iterations, created_at) VALUES (?, ?, '', 'h', 's', 1, 1)").run(id, mail);
  return d;
}
const cat = (d, id, uid, desc, p, orden) => d.prepare('INSERT INTO catalog (id, user_id, producto, seccion, d, x, u, p, orden, created_at, updated_at) VALUES (?, ?, \'LoRa Bombas\', \'Equipos\', ?, \'\', \'u\', ?, ?, 1, 1)').run(id, uid, desc, p, orden);
const bud = (d, id, uid, numero, token) => d.prepare("INSERT INTO budgets (id, user_id, numero, titulo, data, share_token, shared_data, created_at, updated_at) VALUES (?, ?, ?, 'Pozos', '{}', ?, ?, 1, 1)").run(id, uid, numero, token, token ? '{}' : null);

function setup() {
  const remote = db([['r-yo', YO], ['r-otro', 'otro@ejemplo.com']]);
  const local = db([['l-yo', YO]]);
  cat(remote, 'c1', 'r-yo', 'Nodo de campo LoRa', '500', 1);
  cat(remote, 'c2', 'r-yo', "Mástil 'alto'", '', 2);
  cat(remote, 'c-otro', 'r-otro', 'Ajeno', '9', 1);
  bud(remote, 'b1', 'r-yo', '2026-0001', 'ab'.repeat(32));
  bud(remote, 'b2', 'r-yo', '2026-0002', null);
  bud(remote, 'b-otro', 'r-otro', 'X', null);
  const dbs = { local, remote };
  const io = {
    hooks: {},
    async query(where, sql) { return dbs[where].prepare(sql).all().map((r) => ({ ...r })); },
    async exec(where, sql) { if (this.hooks.exec) return this.hooks.exec(where, sql, dbs); dbs[where].exec(sql); },
  };
  const dir = mkdtempSync(join(tmpdir(), 'presupuestos-sync-'));
  const store = createStore(dir);
  const backups = () => { try { return readdirSync(join(dir, 'respaldos')); } catch { return []; } };
  return { local, remote, io, store, dir, backups, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const snapOf = async (t, where) => fingerprint(await readAll(t.io, where, YO));

test('bajar copia la nube y guarda la foto', async () => {
  const t = setup();
  try {
    assert.deepEqual(await bajar(t.io, YO, t.store), { catalog: 2, budgets: 2 });
    assert.equal(await snapOf(t, 'local'), await snapOf(t, 'remote'));
    assert.equal(fingerprint(t.store.loadSnapshot(YO)), await snapOf(t, 'remote'));
  } finally { t.done(); }
});
test('sin una bajada previa no sube', async () => {
  const t = setup();
  try {
    await assert.rejects(subir(t.io, YO, t.store, { confirmar: true }), (e) => e instanceof SyncError && /db:bajar/.test(e.message));
    assert.equal(t.backups().length, 0);
  } finally { t.done(); }
});
test('sin cambios no hay nada para subir', async () => {
  const t = setup();
  try {
    await bajar(t.io, YO, t.store);
    assert.equal((await subir(t.io, YO, t.store, { confirmar: true })).status, 'nada');
    assert.equal(t.backups().length, 0);
  } finally { t.done(); }
});
test('sin --confirmar sólo muestra el resumen', async () => {
  const t = setup();
  try {
    await bajar(t.io, YO, t.store);
    const before = await snapOf(t, 'remote');
    t.local.prepare("UPDATE catalog SET p = '450' WHERE id = 'c1'").run();
    const r = await subir(t.io, YO, t.store);
    assert.equal(r.status, 'resumen');
    assert.match(describe(r.diff), /Catálogo: 1 cambiados \(Nodo de campo LoRa\)\./);
    assert.match(describe(r.diff), /Presupuestos: sin cambios\./);
    assert.equal(await snapOf(t, 'remote'), before, 'la nube no cambió');
    assert.equal(t.backups().length, 0, 'sin respaldo');
  } finally { t.done(); }
});
test('con --confirmar respalda, sube, verifica y deja de haber cambios', async () => {
  const t = setup();
  try {
    await bajar(t.io, YO, t.store);
    const original = await readAll(t.io, 'remote', YO);
    t.local.prepare("UPDATE catalog SET p = '450' WHERE id = 'c1'").run();
    t.local.prepare("DELETE FROM catalog WHERE id = 'c2'").run();
    cat(t.local, 'c3', 'l-yo', 'Cable nuevo', '2.5', 3);
    bud(t.local, 'b3', 'l-yo', '2026-0003', null);
    const r = await subir(t.io, YO, t.store, { confirmar: true });
    assert.equal(r.status, 'subido');
    assert.equal(await snapOf(t, 'remote'), await snapOf(t, 'local'));
    const backup = JSON.parse(readFileSync(r.backup, 'utf8'));
    assert.equal(fingerprint(backup.rows), fingerprint(original), 'el respaldo es la nube de antes');
    assert.equal(backup.mail, YO);
    assert.equal(fingerprint(t.store.loadSnapshot(YO)), await snapOf(t, 'remote'), 'la foto se actualiza');
    assert.equal((await subir(t.io, YO, t.store, { confirmar: true })).status, 'nada');
    const otro = t.remote.prepare("SELECT id FROM catalog WHERE user_id = 'r-otro' UNION ALL SELECT id FROM budgets WHERE user_id = 'r-otro'").all().map((x) => x.id);
    assert.deepEqual(otro, ['c-otro', 'b-otro'], 'lo de otros usuarios queda');
    assert.equal(t.remote.prepare("SELECT pass_hash FROM users WHERE id = 'r-yo'").get().pass_hash, 'h');
  } finally { t.done(); }
});
test('si la nube cambió después de bajar, no sube nada', async () => {
  const t = setup();
  try {
    await bajar(t.io, YO, t.store);
    t.remote.prepare("UPDATE catalog SET p = '999' WHERE id = 'c1'").run();
    t.local.prepare("UPDATE catalog SET p = '450' WHERE id = 'c1'").run();
    const remoteBefore = await snapOf(t, 'remote'), localBefore = await snapOf(t, 'local');
    await assert.rejects(subir(t.io, YO, t.store, { confirmar: true }), (e) => e instanceof SyncError && /La nube cambió/.test(e.message) && /Nodo de campo LoRa/.test(e.message));
    assert.equal(await snapOf(t, 'remote'), remoteBefore);
    assert.equal(await snapOf(t, 'local'), localBefore);
    assert.equal(t.backups().length, 0);
  } finally { t.done(); }
});
test('si la nube cambia mientras prepara la subida, no escribe', async () => {
  const t = setup();
  try {
    await bajar(t.io, YO, t.store);
    t.local.prepare("UPDATE catalog SET p = '450' WHERE id = 'c1'").run();
    const save = t.store.saveBackup;
    t.store.saveBackup = (...a) => { const f = save(...a); t.remote.prepare("UPDATE catalog SET p = '1' WHERE id = 'c2'").run(); return f; };
    await assert.rejects(subir(t.io, YO, t.store, { confirmar: true }), /cambió mientras preparaba/);
    assert.equal(t.remote.prepare("SELECT p FROM catalog WHERE id = 'c1'").get().p, '500', 'no se escribió');
  } finally { t.done(); }
});
test('si la nube no queda igual, avisa cómo restaurar y no actualiza la foto', async () => {
  const t = setup();
  try {
    await bajar(t.io, YO, t.store);
    const snap = fingerprint(t.store.loadSnapshot(YO));
    t.local.prepare("UPDATE catalog SET p = '450' WHERE id = 'c1'").run();
    t.io.hooks.exec = (where, sql, dbs) => dbs[where].exec(sql.split('\n').filter((l) => !l.includes("'c2'")).join('\n'));
    await assert.rejects(subir(t.io, YO, t.store, { confirmar: true }), /db:restaurar/);
    assert.equal(fingerprint(t.store.loadSnapshot(YO)), snap);
  } finally { t.done(); }
});
test('avisa de los enlaces de clientes que se romperían', async () => {
  const t = setup();
  try {
    await bajar(t.io, YO, t.store);
    t.local.prepare("DELETE FROM budgets WHERE id = 'b1'").run();
    t.local.prepare("DELETE FROM budgets WHERE id = 'b2'").run();
    const r = await subir(t.io, YO, t.store);
    assert.deepEqual(r.diff.brokenLinks.map((b) => b.id), ['b1'], 'b2 no tenía enlace');
    assert.match(describe(r.diff), /ATENCIÓN: .*2026-0001 · Pozos/);
    const d = diff({ catalog: [], budgets: [{ id: 'x', share_token: 'a' }] }, { catalog: [], budgets: [{ id: 'x', share_token: null }] });
    assert.deepEqual(d.brokenLinks.map((b) => b.id), ['x'], 'enlace quitado');
  } finally { t.done(); }
});
test('restaurar vuelve la nube al respaldo y respalda lo de antes', async () => {
  const t = setup();
  try {
    await bajar(t.io, YO, t.store);
    const original = await snapOf(t, 'remote');
    t.local.prepare("UPDATE catalog SET p = '450' WHERE id = 'c1'").run();
    const up = await subir(t.io, YO, t.store, { confirmar: true });
    const subido = await snapOf(t, 'remote');
    const preview = await restaurar(t.io, up.backup, t.store);
    assert.equal(preview.status, 'resumen');
    assert.equal(await snapOf(t, 'remote'), subido, 'sin --confirmar no cambia');
    const r = await restaurar(t.io, up.backup, t.store, { confirmar: true });
    assert.equal(r.status, 'restaurado');
    assert.equal(await snapOf(t, 'remote'), original);
    assert.equal(fingerprint(JSON.parse(readFileSync(r.backup, 'utf8')).rows), subido);
    assert.equal((await restaurar(t.io, up.backup, t.store, { confirmar: true })).status, 'nada');
    await assert.rejects(subir(t.io, YO, t.store, { confirmar: true }), /La nube cambió/, 'después de restaurar hay que bajar');
  } finally { t.done(); }
});
test('correos y respaldos inválidos', async () => {
  const t = setup();
  try {
    await assert.rejects(bajar(t.io, 'yo@x.com & del', t.store), /Correo no válido/);
    await assert.rejects(subir(t.io, "a'b@x.com", t.store), /Correo no válido/);
    await assert.rejects(bajar(t.io, 'nadie@ejemplo.com', t.store), /No existe nadie@ejemplo.com en la nube/);
    t.remote.prepare("INSERT INTO users (id, email, name, pass_hash, pass_salt, iterations, created_at) VALUES ('r-n', 'nuevo@ejemplo.com', '', 'h', 's', 1, 1)").run();
    await assert.rejects(bajar(t.io, 'nuevo@ejemplo.com', t.store), /npm run user:add/);
    const f = t.store.saveBackup('x&y@ejemplo.com', { catalog: [], budgets: [] });
    await assert.rejects(restaurar(t.io, f, t.store, { confirmar: true }), /el correo no es válido/);
  } finally { t.done(); }
});
