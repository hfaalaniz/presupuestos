// Cambio de contraseña probado contra el Worker, con una base SQLite en memoria que imita a D1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';
import { ITERATIONS } from '../src/auth.js';

const SCHEMA = readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8');
const ORIGIN = 'http://localhost';
const MAIL = 'fabian@ejemplo.com';
const OLD = 'clave-vieja-123';
const NEW = 'clave-nueva-456';

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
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
function setup() {
  const DB = fakeD1();
  const salt = randomBytes(16);
  DB.raw.prepare('INSERT INTO users (id, email, name, pass_hash, pass_salt, iterations, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('u1', MAIL, 'Fabián', pbkdf2Sync(OLD, salt, ITERATIONS, 32, 'sha256').toString('base64'), salt.toString('base64'), ITERATIONS, Date.now());
  return { DB };
}
async function call(env, path, { method = 'GET', body, cookie } = {}) {
  const headers = { origin: ORIGIN };
  if (method !== 'GET') headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await worker.fetch(new Request(`${ORIGIN}/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, data: await res.json(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
const login = (env, password) => call(env, 'login', { method: 'POST', body: { email: MAIL, password } });
const change = (env, cookie, current, next) => call(env, 'password', { method: 'POST', body: { current, next }, cookie });

test('cambia la contraseña y cierra sólo las otras sesiones', async () => {
  const env = setup();
  const a = await login(env, OLD), b = await login(env, OLD);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const r = await change(env, a.cookie, OLD, NEW);
  assert.deepEqual([r.status, r.data], [200, { ok: true }]);
  assert.equal((await call(env, 'me', { cookie: a.cookie })).status, 200, 'la sesión actual sigue');
  assert.equal((await call(env, 'me', { cookie: b.cookie })).status, 401, 'la otra sesión se cerró');
  assert.equal((await login(env, OLD)).status, 401);
  assert.equal((await login(env, NEW)).status, 200);
});
test('con la contraseña actual equivocada no cambia nada', async () => {
  const env = setup();
  const a = await login(env, OLD), b = await login(env, OLD);
  const r = await change(env, a.cookie, 'no-es-esta-clave', NEW);
  assert.deepEqual([r.status, r.data.error], [400, 'La contraseña actual no es correcta.']);
  assert.equal((await call(env, 'me', { cookie: b.cookie })).status, 200, 'las sesiones siguen');
  assert.equal((await login(env, NEW)).status, 401);
  assert.equal((await login(env, OLD)).status, 200);
});
test('rechaza una contraseña nueva corta, vacía o igual a la actual', async () => {
  const env = setup();
  const a = await login(env, OLD);
  const corta = await change(env, a.cookie, OLD, '123456789');
  assert.deepEqual([corta.status, corta.data.error], [400, 'La contraseña nueva debe tener al menos 10 caracteres.']);
  assert.equal((await change(env, a.cookie, OLD, undefined)).status, 400);
  const igual = await change(env, a.cookie, OLD, OLD);
  assert.deepEqual([igual.status, igual.data.error], [400, 'La contraseña nueva tiene que ser distinta de la actual.']);
  assert.equal((await login(env, OLD)).status, 200, 'la contraseña sigue siendo la vieja');
});
test('sin sesión no se puede cambiar', async () => {
  const env = setup();
  const r = await change(env, undefined, OLD, NEW);
  assert.equal(r.status, 401);
  assert.equal((await login(env, OLD)).status, 200);
});
test('desde otro origen se rechaza', async () => {
  const env = setup();
  const a = await login(env, OLD);
  const res = await worker.fetch(new Request(`${ORIGIN}/api/password`, {
    method: 'POST', headers: { origin: 'https://otro.sitio', 'content-type': 'application/json', cookie: a.cookie },
    body: JSON.stringify({ current: OLD, next: NEW }),
  }), env);
  assert.equal(res.status, 403);
  assert.equal((await login(env, OLD)).status, 200);
});
test('cinco fallos de la contraseña actual bloquean, también la correcta', async () => {
  const env = setup();
  const a = await login(env, OLD);
  const hash = () => env.DB.raw.prepare('SELECT pass_hash FROM users WHERE id = ?').get('u1').pass_hash;
  const before = hash();
  for (let i = 0; i < 5; i++) assert.equal((await change(env, a.cookie, 'mal-' + i + '-clave', NEW)).status, 400);
  const r = await change(env, a.cookie, OLD, NEW);
  assert.equal(r.status, 429);
  assert.match(r.data.error, /Esperá 15 minutos/);
  assert.equal(hash(), before, 'no se cambió');
  assert.equal((await login(env, OLD)).status, 429, 'el bloqueo es el mismo que el del inicio de sesión');
});
