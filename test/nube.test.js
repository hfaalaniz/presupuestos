// Pantalla Nube: dos Workers, cada uno con su SQLite, hacen de copia local y de nube.
// El local llega a la nube por NUBE_FETCH, con inicio de sesión y cookie reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';
import { checkRows, huella } from '../src/sync-core.js';
import { MAX_SYNC, readRows, replaceRows } from '../src/sync.js';

const MIG = new URL('../migrations/', import.meta.url);
const LOCAL = 'http://localhost:8787', NUBE = 'https://nube.test';
const YO = 'yo@ejemplo.com', CLAVE = 'clave-de-la-nube';

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIG).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(f, MIG), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try { const out = []; for (const s of list) out.push(await s.run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    raw: db,
  };
}
const sha256 = async (s) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex');
async function hashOf(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return Buffer.from(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1000 }, key, 256)).toString('base64');
}
const addUser = async (db, id, mail) => {
  const salt = new Uint8Array(16).fill(7);
  db.raw.prepare('INSERT INTO users (id, email, name, pass_hash, pass_salt, iterations, created_at) VALUES (?, ?, ?, ?, ?, 1000, 1)')
    .run(id, mail, id, await hashOf(CLAVE, salt), Buffer.from(salt).toString('base64'));
};
const cat = (db, id, uid, d, p, orden) => db.raw.prepare("INSERT INTO catalog (id, user_id, producto, seccion, d, x, u, p, orden, created_at, updated_at) VALUES (?, ?, 'LoRa Bombas', 'Equipos', ?, '', 'u', ?, ?, 1, 1)").run(id, uid, d, p, orden);
const bud = (db, id, uid, numero, token) => db.raw.prepare("INSERT INTO budgets (id, user_id, numero, titulo, data, share_token, shared_data, shared_at, created_at, updated_at) VALUES (?, ?, ?, 'Pozos', '{\"a\":1}', ?, ?, ?, 1, 1)")
  .run(id, uid, numero, token, token ? '{}' : null, token ? 5 : null);
const TOKEN = 'ab'.repeat(32);

async function setup() {
  const cloud = fakeD1(), local = fakeD1();
  await addUser(cloud, 'c-yo', YO);
  await addUser(cloud, 'c-otro', 'otro@ejemplo.com');
  await addUser(local, 'l-yo', YO);
  cat(cloud, 'c1', 'c-yo', 'Nodo de campo LoRa', '500', 1);
  cat(cloud, 'c2', 'c-yo', "Mástil 'alto'", '', 2);
  cat(cloud, 'c-otro', 'c-otro', 'Ajeno', '9', 1);
  bud(cloud, 'b1', 'c-yo', '2026-0001', TOKEN);
  bud(cloud, 'b2', 'c-yo', '2026-0002', null);
  bud(cloud, 'b-otro', 'c-otro', 'X', null);
  const now = Date.now();
  local.raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(await sha256('tok'), 'l-yo', now, now + 864e5);
  const cloudEnv = { DB: cloud };
  const t = {
    cloud, local, cloudEnv, calls: 0,
    localEnv: { DB: local, NUBE_URL: NUBE, NUBE_FETCH: (req) => { t.calls++; return worker.fetch(req, cloudEnv); } },
  };
  return t;
}
async function call(env, origin, path, { method = 'GET', body, cookie } = {}) {
  const headers = { origin };
  if (method !== 'GET') headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await worker.fetch(new Request(`${origin}/api/${path}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }), env);
  return { status: res.status, data: await res.json(), headers: res.headers };
}
const L = (t, path, opts = {}) => call(t.localEnv, LOCAL, path, { cookie: 'sid=tok', ...opts });
const rowsOf = async (db, uid) => readRows({ DB: db }, uid);
const backupsOf = (db, uid) => db.raw.prepare('SELECT id, motivo, rows FROM sync_backups WHERE user_id = ? ORDER BY id').all(uid);
const cloudYo = (t) => rowsOf(t.cloud, 'c-yo');
const localYo = (t) => rowsOf(t.local, 'l-yo');
const estado = async (t) => (await L(t, 'nube/estado')).data;
async function conectado(t) {
  assert.equal((await L(t, 'nube/conectar', { method: 'POST', body: { password: CLAVE } })).status, 200);
}
async function bajado(t) {
  await conectado(t);
  const st = await estado(t);
  const r = await L(t, 'nube/bajar', { method: 'POST', body: { huellaNube: st.huellaNube, huellaLocal: st.huellaLocal } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
const shown = (st) => ({ huellaNube: st.huellaNube, huellaLocal: st.huellaLocal });

test('nube: sólo existe en la copia local', async () => {
  const t = await setup();
  assert.equal((await L(t, 'me')).data.nube, true);
  const nubeSesion = await call(t.cloudEnv, NUBE, 'login', { method: 'POST', body: { email: YO, password: CLAVE } });
  const sid = nubeSesion.headers.get('set-cookie').split(';')[0];
  assert.equal(nubeSesion.data.nube, false);
  assert.equal((await call(t.cloudEnv, NUBE, 'me', { cookie: sid })).data.nube, false);
  assert.equal((await call(t.cloudEnv, NUBE, 'nube/estado', { cookie: sid })).status, 404);
  // Una NUBE_URL que apunta a sí misma no cuenta.
  const self = { ...t.localEnv, NUBE_URL: LOCAL };
  assert.equal((await call(self, LOCAL, 'me', { cookie: 'sid=tok' })).data.nube, false);
  assert.equal((await call(self, LOCAL, 'nube/estado', { cookie: 'sid=tok' })).status, 404);
  assert.equal((await call(t.localEnv, LOCAL, 'nube/estado')).status, 401, 'sin sesión local no hay nada');
});

test('nube: conectar con la clave mala no guarda nada; con la buena guarda la sesión', async () => {
  const t = await setup();
  assert.equal((await estado(t)).conectado, false);
  const bad = await L(t, 'nube/conectar', { method: 'POST', body: { password: 'otra-clave-cualquiera' } });
  assert.equal(bad.status, 400, 'nunca 401: cerraría la sesión local');
  assert.match(bad.data.error, /incorrectos/);
  assert.equal((await estado(t)).conectado, false);
  assert.equal((await L(t, 'nube/conectar', { method: 'POST', body: { password: '' } })).status, 400);
  await conectado(t);
  const st = await estado(t);
  assert.equal(st.conectado, true);
  assert.equal(st.cuenta, YO);
  assert.equal(st.nube, 'nube.test');
  assert.match(t.local.raw.prepare('SELECT nube_cookie FROM sync_estado').get().nube_cookie, /^__Host-sid=[0-9a-f]{64}$/);
});

test('nube: la primera vez sólo se puede bajar; bajar deja las dos iguales y respalda esta PC', async () => {
  const t = await setup();
  cat(t.local, 'viejo', 'l-yo', 'Ítem viejo de esta PC', '1', 1);
  const antes = await localYo(t);
  await conectado(t);
  const st = await estado(t);
  assert.equal(st.iguales, false);
  assert.equal(st.conBase, false);
  assert.match(st.alBajar, /Catálogo: 2 nuevos \(Nodo de campo LoRa; Mástil 'alto'\), 1 quitados \(Ítem viejo de esta PC\)/);
  const up = await L(t, 'nube/subir', { method: 'POST', body: shown(st) });
  assert.equal(up.status, 409);
  assert.match(up.data.error, /bajá primero/);
  assert.equal(await huella(await localYo(t)), await huella(antes));
  const wrong = await L(t, 'nube/bajar', { method: 'POST', body: { ...shown(st), huellaLocal: 'x' } });
  assert.equal(wrong.status, 409);
  assert.equal(await huella(await localYo(t)), await huella(antes), 'con la huella vieja no baja');
  const wrongN = await L(t, 'nube/bajar', { method: 'POST', body: { ...shown(st), huellaNube: 'x' } });
  assert.equal(wrongN.status, 409);
  const r = await L(t, 'nube/bajar', { method: 'POST', body: shown(st) });
  assert.equal(r.status, 200);
  assert.equal(r.data.status, 'bajado');
  assert.equal(await huella(await localYo(t)), await huella(await cloudYo(t)));
  const bk = backupsOf(t.local, 'l-yo');
  assert.equal(bk.length, 1);
  assert.equal(bk[0].id, r.data.backup);
  assert.equal(bk[0].motivo, 'Antes de bajar de la nube');
  assert.equal(await huella(JSON.parse(bk[0].rows)), await huella(antes), 'el respaldo es lo que había en esta PC');
  assert.equal(backupsOf(t.cloud, 'c-yo').length, 0, 'bajar no toca la nube');
  const st2 = await estado(t);
  assert.equal(st2.iguales, true);
  assert.equal(st2.conBase, true);
  assert.equal(st2.nubeCambio, false);
  assert.equal(st2.localCambio, false);
  const again = await L(t, 'nube/bajar', { method: 'POST', body: shown(st2) });
  assert.equal(again.data.status, 'nada');
  assert.equal(backupsOf(t.local, 'l-yo').length, 1, 'sin cambios no respalda');
});

test('nube: si las dos ya son iguales, ese es el punto de partida', async () => {
  const t = await setup();
  await bajado(t);
  t.local.raw.prepare('UPDATE sync_estado SET base = NULL, base_at = NULL').run();
  const st = await estado(t);
  assert.equal(st.iguales, true);
  assert.equal(st.conBase, true);
  assert.ok(t.local.raw.prepare('SELECT base FROM sync_estado').get().base);
});

test('nube: subir lleva los cambios de esta PC y respalda la nube', async () => {
  const t = await setup();
  await bajado(t);
  const otroAntes = await huella(await rowsOf(t.cloud, 'c-otro'));
  const nubeAntes = await cloudYo(t);
  const c1 = (await L(t, 'catalog')).data.items.find((c) => c.id === 'c1');
  assert.equal((await L(t, 'catalog/c1', { method: 'PUT', body: { item: { ...c1, p: '600' } } })).status, 200);
  const st = await estado(t);
  assert.equal(st.localCambio, true);
  assert.equal(st.nubeCambio, false);
  assert.equal(st.alSubir, 'Catálogo: 1 cambiados (Nodo de campo LoRa).\nPresupuestos: sin cambios.');
  assert.equal(st.enlacesRotos, 0);
  assert.equal((await L(t, 'nube/subir', { method: 'POST', body: { ...shown(st), huellaNube: 'x' } })).status, 409);
  assert.equal((await L(t, 'nube/subir', { method: 'POST', body: { ...shown(st), huellaLocal: 'x' } })).status, 409);
  assert.equal(backupsOf(t.cloud, 'c-yo').length, 0, 'con huellas viejas no respalda ni escribe');
  const r = await L(t, 'nube/subir', { method: 'POST', body: shown(st) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'subido');
  const nube = await cloudYo(t);
  assert.equal(nube.catalog.find((c) => c.id === 'c1').p, '600');
  assert.equal(await huella(nube), await huella(await localYo(t)));
  const bk = backupsOf(t.cloud, 'c-yo');
  assert.equal(bk.length, 1);
  assert.equal(bk[0].id, r.data.backup);
  assert.equal(bk[0].motivo, 'Antes de subir desde la PC');
  assert.equal(await huella(JSON.parse(bk[0].rows)), await huella(nubeAntes), 'el respaldo es la nube de antes');
  assert.equal(await huella(await rowsOf(t.cloud, 'c-otro')), otroAntes, 'los datos de otra cuenta no cambian');
  const st2 = await estado(t);
  assert.equal(st2.iguales, true);
  assert.equal(st2.localCambio, false, 'la base quedó al día');
  assert.equal((await L(t, 'nube/subir', { method: 'POST', body: shown(st2) })).data.status, 'nada');
});

test('nube: si la nube cambió no sube nada', async () => {
  const t = await setup();
  await bajado(t);
  t.cloud.raw.prepare("UPDATE catalog SET p = '700' WHERE id = 'c1'").run();
  t.local.raw.prepare("UPDATE catalog SET p = '1' WHERE id = 'c2'").run();
  const nubeAntes = await huella(await cloudYo(t));
  const st = await estado(t);
  assert.equal(st.nubeCambio, true);
  assert.equal(st.localCambio, true);
  assert.equal(st.cambiosNube, 'Catálogo: 1 cambiados (Nodo de campo LoRa).\nPresupuestos: sin cambios.');
  const r = await L(t, 'nube/subir', { method: 'POST', body: shown(st) });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /La nube cambió desde la última sincronización/);
  assert.equal(await huella(await cloudYo(t)), nubeAntes);
  assert.equal(backupsOf(t.cloud, 'c-yo').length, 0);
});

test('nube: avisa los enlaces que se romperían al subir, y al bajar nunca', async () => {
  const t = await setup();
  await bajado(t);
  assert.equal((await L(t, 'budgets/b1', { method: 'DELETE' })).status, 200);
  bud(t.local, 'b3', 'l-yo', '2026-0003', 'cd'.repeat(32));
  const st = await estado(t);
  assert.equal(st.enlacesRotos, 1);
  assert.match(st.alSubir, /ATENCIÓN: dejarían de funcionar los enlaces enviados al cliente de: 2026-0001 · Pozos\./);
  assert.match(st.alBajar, /1 quitados \(2026-0003 · Pozos\)/);
  assert.doesNotMatch(st.alBajar, /ATENCIÓN/);
});

test('nube: sesión vencida en la nube', async () => {
  const t = await setup();
  await bajado(t);
  t.cloud.raw.prepare('DELETE FROM sessions').run();
  const st = await estado(t);
  assert.equal(st.conectado, false);
  assert.match(st.nota, /terminó/);
  assert.equal(t.local.raw.prepare('SELECT nube_cookie FROM sync_estado').get().nube_cookie, null);
  await conectado(t);
  const st2 = await estado(t);
  t.cloud.raw.prepare('DELETE FROM sessions').run();
  t.local.raw.prepare("UPDATE catalog SET p = '1' WHERE id = 'c2'").run();
  const r = await L(t, 'nube/subir', { method: 'POST', body: shown(st2) });
  assert.equal(r.status, 409, 'nunca 401: cerraría la sesión local');
  assert.match(r.data.error, /terminó/);
  assert.equal((await L(t, 'me')).status, 200, 'la sesión local sigue');
});

test('nube: desconectar cierra la sesión en la nube', async () => {
  const t = await setup();
  await conectado(t);
  assert.equal(t.cloud.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
  assert.equal((await L(t, 'nube/desconectar', { method: 'POST' })).status, 200);
  assert.equal(t.cloud.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
  assert.equal((await estado(t)).conectado, false);
  assert.equal((await L(t, 'nube/bajar', { method: 'POST', body: {} })).status, 409);
});

test('nube: restaurar el respaldo de la nube y el de esta PC', async () => {
  const t = await setup();
  cat(t.local, 'viejo', 'l-yo', 'Ítem viejo de esta PC', '1', 1);
  const localViejo = await huella(await localYo(t));
  await bajado(t);
  const nubeVieja = await huella(await cloudYo(t));
  t.local.raw.prepare("UPDATE catalog SET p = '600' WHERE id = 'c1'").run();
  const st = await estado(t);
  const up = await L(t, 'nube/subir', { method: 'POST', body: shown(st) });
  assert.equal(up.status, 200);

  const list = (await L(t, 'nube/respaldos')).data;
  assert.deepEqual(list.nube.map((b) => [b.id, b.motivo, b.catalog_n, b.budgets_n]), [[up.data.backup, 'Antes de subir desde la PC', 2, 2]]);
  assert.equal(list.local.length, 1);
  assert.equal(list.local[0].motivo, 'Antes de bajar de la nube');

  const p = (await L(t, `nube/respaldos/nube/${up.data.backup}`)).data;
  assert.equal(p.iguales, false);
  assert.equal(p.resumen, 'Catálogo: 1 cambiados (Nodo de campo LoRa).\nPresupuestos: sin cambios.');
  assert.equal((await L(t, 'nube/restaurar', { method: 'POST', body: { donde: 'nube', id: up.data.backup, huella: 'x' } })).status, 409);
  const r = await L(t, 'nube/restaurar', { method: 'POST', body: { donde: 'nube', id: up.data.backup, huella: p.huella } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await huella(await cloudYo(t)), nubeVieja);
  const bk = backupsOf(t.cloud, 'c-yo');
  assert.equal(bk.length, 2, 'antes de restaurar respalda lo que había');
  assert.equal(bk[1].motivo, `Antes de restaurar el respaldo n.º ${up.data.backup}`);
  assert.equal((await estado(t)).nubeCambio, true, 'después hay que bajar para tenerlo acá');

  const pl = (await L(t, `nube/respaldos/local/${list.local[0].id}`)).data;
  assert.doesNotMatch(pl.resumen, /ATENCIÓN/);
  assert.equal((await L(t, 'nube/restaurar', { method: 'POST', body: { donde: 'local', id: list.local[0].id, huella: 'x' } })).status, 409);
  const rl = await L(t, 'nube/restaurar', { method: 'POST', body: { donde: 'local', id: list.local[0].id, huella: pl.huella } });
  assert.equal(rl.status, 200);
  assert.equal(await huella(await localYo(t)), localViejo);
  assert.equal(backupsOf(t.local, 'l-yo').length, 2);
  assert.equal((await L(t, 'nube/respaldos/local/999')).status, 404);
  assert.equal((await L(t, 'nube/restaurar', { method: 'POST', body: { donde: 'otro', id: 1, huella: 'x' } })).status, 400);
});

test('sync/datos en la nube: reemplaza en una transacción y controla todo', async () => {
  const t = await setup();
  const s = await call(t.cloudEnv, NUBE, 'login', { method: 'POST', body: { email: YO, password: CLAVE } });
  const C = (path, opts = {}) => call(t.cloudEnv, NUBE, path, { cookie: s.headers.get('set-cookie').split(';')[0], ...opts });
  const g = (await C('sync/datos')).data;
  assert.equal(g.huella, await huella(await cloudYo(t)));
  assert.deepEqual(g.rows.catalog.map((c) => c.id), ['c1', 'c2'], 'sólo los del usuario');
  const antes = g.huella;
  const nuevo = { catalog: [{ ...g.rows.catalog[0], p: '1' }], budgets: g.rows.budgets };
  assert.equal((await C('sync/datos', { method: 'POST', body: { base: 'x', rows: nuevo } })).status, 409);
  assert.equal((await C('sync/datos', { method: 'POST', body: { rows: nuevo } })).status, 409, 'sin base no reemplaza');
  assert.equal((await C('sync/datos', { method: 'POST', body: { base: antes, rows: { catalog: [{ id: 'z' }], budgets: [] } } })).status, 400);
  // Un id que ya usa otra cuenta: falla entera, sin respaldo y sin borrar nada.
  const ajeno = { catalog: [...nuevo.catalog, { ...g.rows.catalog[1], id: 'c-otro' }], budgets: g.rows.budgets };
  const r409 = await C('sync/datos', { method: 'POST', body: { base: antes, rows: ajeno } });
  assert.equal(r409.status, 409);
  assert.match(r409.data.error, /otra cuenta/);
  assert.equal(await huella(await cloudYo(t)), antes);
  assert.equal(backupsOf(t.cloud, 'c-yo').length, 0);
  assert.equal(t.cloud.raw.prepare("SELECT d FROM catalog WHERE id = 'c-otro'").get().d, 'Ajeno');
  const ok = await C('sync/datos', { method: 'POST', body: { base: antes, rows: nuevo, motivo: 'Prueba' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.huella, await huella(nuevo));
  assert.equal(await huella(await cloudYo(t)), await huella(nuevo));
  assert.equal(backupsOf(t.cloud, 'c-yo')[0].motivo, 'Prueba');
  // Se guardan los 10 últimos respaldos.
  let base = ok.data.huella;
  for (let i = 0; i < 11; i++) {
    const rows = { catalog: [{ ...nuevo.catalog[0], p: String(i + 10) }], budgets: nuevo.budgets };
    const r = await C('sync/datos', { method: 'POST', body: { base, rows } });
    assert.equal(r.status, 200);
    base = r.data.huella;
  }
  const bks = (await C('sync/respaldos')).data.respaldos;
  assert.equal(bks.length, 10);
  assert.equal(bks[0].id, Math.max(...backupsOf(t.cloud, 'c-yo').map((b) => b.id)), 'los más nuevos primero');
  const one = (await C(`sync/respaldos/${bks[0].id}`)).data;
  assert.equal(one.rows.catalog[0].p, '19');
  assert.equal((await C('sync/respaldos/abc')).status, 404);
  // Los respaldos de otra cuenta no se ven.
  const s2 = await call(t.cloudEnv, NUBE, 'login', { method: 'POST', body: { email: 'otro@ejemplo.com', password: CLAVE } });
  const otro = s2.headers.get('set-cookie').split(';')[0];
  assert.equal((await call(t.cloudEnv, NUBE, 'sync/respaldos', { cookie: otro })).data.respaldos.length, 0);
  assert.equal((await call(t.cloudEnv, NUBE, `sync/respaldos/${bks[0].id}`, { cookie: otro })).status, 404);
  assert.equal((await call(t.cloudEnv, NUBE, 'sync/datos')).status, 401, 'sin sesión no hay datos');
});

test('sync/datos: tope de tamaño', async () => {
  const t = await setup();
  const s = await call(t.cloudEnv, NUBE, 'login', { method: 'POST', body: { email: YO, password: CLAVE } });
  const cookie = s.headers.get('set-cookie').split(';')[0];
  const g = (await call(t.cloudEnv, NUBE, 'sync/datos', { cookie })).data;
  const big = { catalog: g.rows.catalog, budgets: [{ ...g.rows.budgets[1], data: JSON.stringify('x'.repeat(MAX_SYNC)) }] };
  const r = await call(t.cloudEnv, NUBE, 'sync/datos', { method: 'POST', cookie, body: { base: g.huella, rows: big } });
  assert.equal(r.status, 413);
  assert.equal(await huella(await cloudYo(t)), g.huella);
});

test('nube: sin conexión y nube sin la versión nueva', async () => {
  const t = await setup();
  await conectado(t);
  t.localEnv.NUBE_FETCH = async () => { throw new Error('sin red'); };
  const r = await L(t, 'nube/estado');
  assert.equal(r.status, 502);
  assert.match(r.data.error, /No hay conexión con la nube/);
  t.localEnv.NUBE_FETCH = async () => new Response(JSON.stringify({ error: 'Ruta inexistente.' }), { status: 404 });
  const v = await L(t, 'nube/estado');
  assert.equal(v.status, 502);
  assert.match(v.data.error, /falta publicar/);
});

test('replaceRows: si la base no quedó igual a lo enviado, avisa', async () => {
  const t = await setup();
  const current = await cloudYo(t);
  // Una base que «pierde» los INSERT del catálogo.
  const DB = { ...t.cloud, prepare: (sql) => (sql.startsWith('INSERT INTO catalog') ? { bind: () => ({ run: async () => ({ meta: { changes: 0 } }) }) } : t.cloud.prepare(sql)) };
  await assert.rejects(replaceRows({ DB }, 'c-yo', current, current, 'Prueba'), (e) => e.status === 500 && /NO quedaron iguales/.test(e.message));
});

test('nube: si la nube no quedó igual después de subir, avisa con el respaldo', async () => {
  const t = await setup();
  await bajado(t);
  t.local.raw.prepare("UPDATE catalog SET p = '1' WHERE id = 'c2'").run();
  const st = await estado(t);
  // Una nube que responde bien a la subida pero no escribe nada.
  const real = t.localEnv.NUBE_FETCH;
  t.localEnv.NUBE_FETCH = async (req) => (req.method === 'POST' && new URL(req.url).pathname === '/api/sync/datos'
    ? new Response(JSON.stringify({ backup: 77, huella: 'x' }), { status: 200 })
    : real(req));
  const r = await L(t, 'nube/subir', { method: 'POST', body: shown(st) });
  assert.equal(r.status, 500);
  assert.match(r.data.error, /NO quedó igual.*n\.º 77/);
});

test('nube: bajar y subir guardan cómo quedó la nube', async () => {
  const t = await setup();
  await bajado(t);
  const base = () => JSON.parse(t.local.raw.prepare('SELECT base FROM sync_estado').get().base);
  assert.equal(await huella(base()), await huella(await cloudYo(t)), 'después de bajar');
  t.local.raw.prepare("UPDATE catalog SET p = '1' WHERE id = 'c2'").run();
  const r = await L(t, 'nube/subir', { method: 'POST', body: shown(await estado(t)) });
  assert.equal(r.status, 200);
  assert.equal(await huella(base()), await huella(await localYo(t)), 'después de subir');
});

test('checkRows: tipos, identificadores y contenido', () => {
  const c = { id: 'c', producto: '', seccion: '', d: 'x', x: '', u: 'u', p: '', orden: 1, created_at: 1, updated_at: 1 };
  const b = { id: 'b', numero: '', cliente: '', titulo: '', total: 1.5, sin_precio: 0, data: '{}', version: 1, share_token: null, shared_data: null, shared_at: null, created_at: 1, updated_at: 1 };
  assert.equal(checkRows({ catalog: [c], budgets: [b] }), null);
  assert.match(checkRows(null), /formato/);
  assert.match(checkRows({ catalog: [] }), /formato/);
  assert.match(checkRows({ catalog: [c, c], budgets: [] }), /repetido/);
  assert.match(checkRows({ catalog: [{ ...c, orden: '1' }], budgets: [] }), /orden/);
  assert.match(checkRows({ catalog: [{ ...c, orden: 1.5 }], budgets: [] }), /orden/);
  assert.match(checkRows({ catalog: [{ ...c, p: null }], budgets: [] }), /columna p/);
  assert.match(checkRows({ catalog: [{ ...c, id: '' }], budgets: [] }), /Identificador/);
  assert.match(checkRows({ catalog: [], budgets: [{ ...b, total: Infinity }] }), /total/);
  assert.match(checkRows({ catalog: [], budgets: [{ ...b, data: '{roto' }] }), /dañado/);
  assert.match(checkRows({ catalog: [], budgets: [{ ...b, shared_data: '{roto' }] }), /dañado/);
  assert.match(checkRows({ catalog: [], budgets: [{ ...b, share_token: 'corto' }] }), /enlace/);
  assert.equal(checkRows({ catalog: [], budgets: [{ ...b, share_token: TOKEN, shared_data: '{}', shared_at: 3 }] }), null);
  assert.match(checkRows({ catalog: [], budgets: [[]] }), /formato/);
});
