// Catálogo: API contra el Worker (SQLite en memoria que imita a D1), datos base y funciones puras.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';
import { CATALOGO_BASE } from '../public/js/catalogo-base.js';
import { checkCatalogItem, groupRuns, toBudgetItem } from '../public/js/catalogo.js';
import { trapezoide } from '../public/js/trapezoide.js';

const MIG = new URL('../migrations/', import.meta.url);
const ORIGIN = 'http://localhost';

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIG).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(f, MIG), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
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
// Sesiones creadas directo en la base: estas pruebas no son del inicio de sesión.
async function sha256(s) { return Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex'); }
async function setup() {
  const DB = fakeD1(), now = Date.now(), cookies = {};
  for (const u of ['u1', 'u2']) {
    DB.raw.prepare('INSERT INTO users (id, email, name, pass_hash, pass_salt, iterations, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(u, `${u}@ejemplo.com`, u, 'x', 'x', 1, now);
    const token = `tok-${u}`;
    DB.raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(await sha256(token), u, now, now + 864e5);
    cookies[u] = `sid=${token}`;
  }
  return { env: { DB }, cookies };
}
async function call(env, path, { method = 'GET', body, cookie } = {}) {
  const headers = { origin: ORIGIN };
  if (method !== 'GET') headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await worker.fetch(new Request(`${ORIGIN}/api/${path}`, { method, headers, body: body === undefined ? (method === 'GET' ? undefined : '{}') : JSON.stringify(body) }), env);
  return { status: res.status, data: await res.json() };
}

// La lista de LoRa Bombas que pegó Fabián el 19/12/2026, en ese orden.
const LORA_PEGADA = [
  'Nodo de campo LoRa', 'Central LoRa USB', 'Antena 920 MHz con cable coaxial y descargador', 'Mástil o torre para antena',
  'Transmisor de presión 4–20 mA', 'Sensor de corriente', 'Medidor de energía trifásico Modbus', 'Actuador de llave de paso 24 V',
  'Tablero de potencia y mando por bomba', 'Puesta a tierra y protección contra sobretensiones', 'Licencia LoRa Bombas por PC',
  'Estudio de enlace de radio', 'Instalación y montaje de nodo', 'Instalación de central y software', 'Configuración y puesta en marcha',
  'Capacitación de operadores', 'Traslado y viáticos', 'Soporte técnico mensual',
];

test('datos base: LoRa Bombas en el orden pegado, después Trapezoide, todos sin precio', () => {
  const lora = CATALOGO_BASE.filter((c) => c.producto === 'LoRa Bombas');
  const trap = CATALOGO_BASE.filter((c) => c.producto === 'Trapezoide');
  assert.deepEqual(lora.map((c) => c.d), LORA_PEGADA);
  assert.deepEqual(trap.map((c) => c.d), trapezoide().items.map((i) => i.d));
  assert.deepEqual(trap.map((c) => c.u), trapezoide().items.map((i) => i.u));
  assert.equal(CATALOGO_BASE.length, lora.length + trap.length);
  assert.equal(CATALOGO_BASE.indexOf(trap[0]), lora.length, 'Trapezoide va después de LoRa Bombas');
  assert.deepEqual([...new Set(lora.map((c) => c.seccion))], ['Equipos', 'Software', 'Servicios']);
  for (const c of CATALOGO_BASE) {
    assert.equal(c.p, '', `${c.d} no debe traer precio`);
    assert.equal(checkCatalogItem(c).error, undefined, c.d);
  }
});
test('carga base en un catálogo vacío, una sola vez y en orden', async () => {
  const { env, cookies } = await setup();
  const r = await call(env, 'catalog/cargar-base', { method: 'POST', cookie: cookies.u1 });
  assert.deepEqual([r.status, r.data], [201, { added: CATALOGO_BASE.length }]);
  const list = (await call(env, 'catalog', { cookie: cookies.u1 })).data.items;
  assert.deepEqual(list.map((c) => [c.producto, c.seccion, c.d, c.x, c.u, c.p]), CATALOGO_BASE.map((c) => [c.producto, c.seccion, c.d, c.x, c.u, c.p]));
  const again = await call(env, 'catalog/cargar-base', { method: 'POST', cookie: cookies.u1 });
  assert.equal(again.status, 409);
  assert.equal((await call(env, 'catalog', { cookie: cookies.u1 })).data.items.length, CATALOGO_BASE.length);
});
test('cada usuario ve y toca sólo su catálogo', async () => {
  const { env, cookies } = await setup();
  await call(env, 'catalog/cargar-base', { method: 'POST', cookie: cookies.u1 });
  assert.deepEqual((await call(env, 'catalog', { cookie: cookies.u2 })).data.items, []);
  const id = (await call(env, 'catalog', { cookie: cookies.u1 })).data.items[0].id;
  const put = await call(env, `catalog/${id}`, { method: 'PUT', cookie: cookies.u2, body: { item: { d: 'Ajeno', p: '1' } } });
  assert.equal(put.status, 404);
  assert.equal((await call(env, `catalog/${id}`, { method: 'DELETE', cookie: cookies.u2 })).status, 404);
  const mine = (await call(env, 'catalog', { cookie: cookies.u1 })).data.items[0];
  assert.deepEqual([mine.d, mine.p], ['Nodo de campo LoRa', '']);
});
test('agregar, poner precio y quitar', async () => {
  const { env, cookies } = await setup();
  await call(env, 'catalog/cargar-base', { method: 'POST', cookie: cookies.u1 });
  const add = await call(env, 'catalog', { method: 'POST', cookie: cookies.u1, body: { item: { producto: 'Otro', seccion: '', d: '  Cable  ', x: '', u: 'm', p: '2,5' } } });
  assert.equal(add.status, 201);
  assert.deepEqual([add.data.item.d, add.data.item.p, add.data.item.orden], ['Cable', '2.5', CATALOGO_BASE.length + 1]);
  let list = (await call(env, 'catalog', { cookie: cookies.u1 })).data.items;
  assert.equal(list.at(-1).id, add.data.item.id, 'lo nuevo va al final');
  const nodo = list[0];
  const put = await call(env, `catalog/${nodo.id}`, { method: 'PUT', cookie: cookies.u1, body: { item: { ...nodo, p: '500' } } });
  assert.equal(put.status, 200);
  list = (await call(env, 'catalog', { cookie: cookies.u1 })).data.items;
  assert.deepEqual([list[0].id, list[0].p], [nodo.id, '500'], 'el precio se guarda y el orden no cambia');
  assert.equal((await call(env, `catalog/${add.data.item.id}`, { method: 'DELETE', cookie: cookies.u1 })).status, 200);
  assert.equal((await call(env, 'catalog', { cookie: cookies.u1 })).data.items.length, CATALOGO_BASE.length);
});
test('rechaza ítems inválidos', async () => {
  const { env, cookies } = await setup();
  const bad = async (item) => (await call(env, 'catalog', { method: 'POST', cookie: cookies.u1, body: { item } }));
  assert.deepEqual([(await bad({ d: '   ' })).status, (await bad({ d: '   ' })).data.error], [400, 'Falta la descripción del ítem.']);
  assert.equal((await bad({ d: 'X', p: '-1' })).status, 400);
  assert.equal((await bad({ d: 'X', p: 'abc' })).status, 400);
  assert.equal((await bad({ d: 'X', p: '1e3' })).status, 400);
  assert.equal((await bad({ d: 'X', u: 5 })).status, 400);
  assert.equal((await bad({ d: 'X'.repeat(501) })).status, 400);
  assert.equal((await bad(null)).status, 400);
  assert.equal((await call(env, 'catalog', { cookie: cookies.u1 })).data.items.length, 0);
});
test('sin sesión no hay catálogo', async () => {
  const { env } = await setup();
  assert.equal((await call(env, 'catalog')).status, 401);
  assert.equal((await call(env, 'catalog/cargar-base', { method: 'POST' })).status, 401);
});
test('pasar un ítem del catálogo al presupuesto', () => {
  assert.deepEqual(toBudgetItem({ d: 'Nodo', x: 'Con gabinete', u: 'u', p: '500' }, '3'), { d: 'Nodo\nCon gabinete', q: '3', u: 'u', p: '500' });
  assert.deepEqual(toBudgetItem({ d: 'Traslado', x: '', u: 'km', p: '' }), { d: 'Traslado', q: '1', u: 'km', p: '' });
});
test('agrupa por producto y sección sin reordenar', () => {
  const L = [
    { producto: 'B', seccion: 'S2', d: '1' }, { producto: 'B', seccion: 'S1', d: '2' },
    { producto: 'A', seccion: 'S1', d: '3' }, { producto: 'A', seccion: 'S1', d: '4' },
  ];
  const g = groupRuns(L);
  assert.deepEqual(g.map((x) => x.producto), ['B', 'A']);
  assert.deepEqual(g[0].secciones.map((s) => s.seccion), ['S2', 'S1']);
  assert.deepEqual(g.flatMap((x) => x.secciones.flatMap((s) => s.items.map((i) => i.d))), ['1', '2', '3', '4']);
});
