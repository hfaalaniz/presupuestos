// Sincronización desde la app entre la copia local (npm run dev) y la nube.
//
// /api/sync/...  existe en todas las instalaciones y trabaja sobre los datos del usuario de la sesión:
//   GET  sync/datos            catálogo y presupuestos, con su huella
//   POST sync/datos            {base, rows, motivo}: los reemplaza en una transacción, sólo si la
//                              huella actual sigue siendo `base`, y guarda antes un respaldo
//   GET  sync/respaldos        lista de respaldos
//   GET  sync/respaldos/:id    un respaldo con sus datos
//
// /api/nube/...  sólo en la copia local (variable NUBE_URL en .dev.vars). Este Worker habla con la
// nube en nombre del usuario, con la sesión que abrió allá (tabla sync_estado):
//   GET  nube/estado, POST nube/conectar {password}, POST nube/desconectar,
//   POST nube/bajar y nube/subir {huellaNube, huellaLocal}: las huellas de lo que el usuario vio en
//   pantalla; si alguna de las dos copias cambió desde entonces no se hace nada,
//   GET  nube/respaldos, GET nube/respaldos/:donde/:id, POST nube/restaurar {donde, id, huella}.
// Las respuestas 401 de la nube nunca llegan al navegador como 401: eso cerraría la sesión LOCAL.
import { TABLES, checkRows, describe, diff, huella } from './sync-core.js';
import { HttpError, fail, json, readJson } from './http.js';

// D1 guarda hasta 2 MB por fila y cada respaldo es una fila: los datos de un usuario no pueden pasar de esto.
export const MAX_SYNC = 1900000;
export const KEEP_BACKUPS = 10;
const size = (s) => new TextEncoder().encode(s).length;
const TOO_BIG = 'Los datos son demasiado grandes para sincronizarlos (más de 1,9 MB).';

export async function readRows(env, uid) {
  const rows = {};
  for (const [t, cols] of Object.entries(TABLES)) {
    const { results } = await env.DB.prepare(`SELECT ${cols.join(', ')} FROM ${t} WHERE user_id = ? ORDER BY id`).bind(uid).all();
    rows[t] = results;
  }
  return rows;
}

/**
 * Deja los datos del usuario iguales a `rows`, en una sola transacción que primero guarda
 * `current` (lo que había) como respaldo. Verifica el resultado. Devuelve {backup, huella}.
 */
export async function replaceRows(env, uid, current, rows, motivo) {
  const problem = checkRows(rows);
  if (problem) throw new HttpError(400, problem);
  const before = JSON.stringify(current);
  if (size(JSON.stringify(rows)) > MAX_SYNC || size(before) > MAX_SYNC) throw new HttpError(413, TOO_BIG);
  const db = env.DB, now = Date.now();
  const st = [db.prepare('INSERT INTO sync_backups (user_id, motivo, rows, catalog_n, budgets_n, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(uid, String(motivo).slice(0, 200), before, current.catalog.length, current.budgets.length, now)];
  for (const t of Object.keys(TABLES)) st.push(db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(uid));
  for (const [t, cols] of Object.entries(TABLES)) {
    const sql = `INSERT INTO ${t} (user_id, ${cols.join(', ')}) VALUES (?${', ?'.repeat(cols.length)})`;
    for (const r of rows[t]) st.push(db.prepare(sql).bind(uid, ...cols.map((c) => r[c] ?? null)));
  }
  st.push(db.prepare('DELETE FROM sync_backups WHERE user_id = ? AND id NOT IN (SELECT id FROM sync_backups WHERE user_id = ? ORDER BY id DESC LIMIT ?)')
    .bind(uid, uid, KEEP_BACKUPS));
  try {
    await db.batch(st);
  } catch (e) {
    if (/UNIQUE|PRIMARY KEY|constraint/i.test(String(e && e.message))) {
      throw new HttpError(409, 'No se pudo guardar: algún identificador o enlace ya lo usa otra cuenta. No cambió nada.');
    }
    throw e;
  }
  const h = await huella(rows);
  if (await huella(await readRows(env, uid)) !== h) throw new HttpError(500, 'Los datos NO quedaron iguales a los enviados.');
  const last = await db.prepare('SELECT MAX(id) AS id FROM sync_backups WHERE user_id = ?').bind(uid).first();
  return { backup: last.id, huella: h };
}

async function listBackups(env, uid) {
  const { results } = await env.DB.prepare('SELECT id, motivo, catalog_n, budgets_n, created_at FROM sync_backups WHERE user_id = ? ORDER BY id DESC').bind(uid).all();
  return results;
}
async function getBackup(env, uid, id) {
  if (!/^\d{1,15}$/.test(String(id))) throw new HttpError(404, 'No encontré ese respaldo.');
  const r = await env.DB.prepare('SELECT id, motivo, rows, created_at FROM sync_backups WHERE id = ? AND user_id = ?').bind(Number(id), uid).first();
  if (!r) throw new HttpError(404, 'No encontré ese respaldo.');
  return { id: r.id, motivo: r.motivo, created_at: r.created_at, rows: JSON.parse(r.rows) };
}

/* ---------- /api/sync: en todas las instalaciones ---------- */
export async function syncApi(req, env, user, parts) {
  const m = req.method;
  if (parts[0] === 'datos' && !parts[1]) {
    if (m === 'GET') {
      const rows = await readRows(env, user.id);
      return json({ rows, huella: await huella(rows) });
    }
    if (m === 'POST') {
      const body = await readJson(req, MAX_SYNC + 64 * 1024, TOO_BIG);
      const current = await readRows(env, user.id);
      if (typeof body.base !== 'string' || await huella(current) !== body.base) {
        return fail(409, 'Los datos cambiaron desde que los miraste: no reemplacé nada. Revisá el estado de nuevo.');
      }
      return json(await replaceRows(env, user.id, current, body.rows, body.motivo || 'Antes de sincronizar'));
    }
    return fail(405, 'Método no permitido.');
  }
  if (parts[0] === 'respaldos' && m === 'GET') {
    if (!parts[1]) return json({ respaldos: await listBackups(env, user.id) });
    if (!parts[2]) return json(await getBackup(env, user.id, parts[1]));
  }
  return fail(404, 'Ruta inexistente.');
}

/* ---------- /api/nube: sólo en la copia local ---------- */
/** La copia local tiene NUBE_URL; la nube no, y nunca se llama a sí misma. */
export function nubeActiva(env, url) {
  if (!env.NUBE_URL) return false;
  try { return new URL(env.NUBE_URL).origin !== url.origin; } catch { return false; }
}

const SESION_TERMINADA = 'La sesión en la nube terminó. Conectate de nuevo.';
const SIN_SESION = 'Todavía no te conectaste con la nube.';

async function estado(env, uid) {
  return (await env.DB.prepare('SELECT nube_cookie, base, base_at FROM sync_estado WHERE user_id = ?').bind(uid).first()) || {};
}
function setCookie(env, uid, cookie) {
  return env.DB.prepare('INSERT INTO sync_estado (user_id, nube_cookie) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET nube_cookie = excluded.nube_cookie')
    .bind(uid, cookie).run();
}
function setBase(env, uid, rows) {
  return env.DB.prepare('INSERT INTO sync_estado (user_id, base, base_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET base = excluded.base, base_at = excluded.base_at')
    .bind(uid, JSON.stringify(rows), Date.now()).run();
}

/** Pedido a la nube. Devuelve {status, data, headers}; sin conexión, error 502. */
async function nube(env, cookie, path, method = 'GET', body) {
  const headers = {};
  if (method !== 'GET') headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  let res;
  try {
    res = await (env.NUBE_FETCH || fetch)(new Request(new URL(`/api/${path}`, env.NUBE_URL), {
      method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    }));
  } catch {
    throw new HttpError(502, 'No hay conexión con la nube. Revisá internet y probá de nuevo.');
  }
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}
/** Pedido a la nube con la sesión guardada; los errores quedan con un código que no cierra la sesión local. */
async function nubeOk(env, uid, cookie, path, method, body) {
  if (!cookie) throw new HttpError(409, SIN_SESION);
  const r = await nube(env, cookie, path, method, body);
  if (r.status === 401) {
    await setCookie(env, uid, null);
    const e = new HttpError(409, SESION_TERMINADA);
    e.expired = true;
    throw e;
  }
  if (r.status === 404 && r.data.error === 'Ruta inexistente.') {
    throw new HttpError(502, 'La nube todavía no tiene la sincronización: falta publicar la versión nueva de la app.');
  }
  if (r.status >= 400) throw new HttpError([400, 404, 409, 413, 429].includes(r.status) ? r.status : 502, r.data.error || `La nube respondió con un error (${r.status}).`);
  return r.data;
}

const cambio = (h) => `${h} cambió desde que miraste el estado: no hice nada. Revisalo de nuevo.`;
async function checkShown(body, local, cloud) {
  if (cloud && await huella(cloud) !== body.huellaNube) throw new HttpError(409, cambio('La nube'));
  if (local && await huella(local) !== body.huellaLocal) throw new HttpError(409, cambio('La copia local'));
}

export async function nubeApi(req, env, user, parts, url) {
  if (!nubeActiva(env, url)) return fail(404, 'Ruta inexistente.');
  const m = req.method, uid = user.id;
  const est = await estado(env, uid), cookie = est.nube_cookie || null;
  const route = `${m} ${parts.join('/')}`;

  if (route === 'GET estado') {
    const local = await readRows(env, uid), hL = await huella(local);
    const out = { conectado: false, nube: new URL(env.NUBE_URL).host, cuenta: user.email, huellaLocal: hL };
    if (!cookie) return json(out);
    let cloud;
    try { cloud = (await nubeOk(env, uid, cookie, 'sync/datos')).rows; } catch (e) {
      if (e.expired) return json({ ...out, nota: SESION_TERMINADA });
      throw e;
    }
    const hN = await huella(cloud);
    let base = est.base ? JSON.parse(est.base) : null, baseAt = est.base_at || null;
    // Si las dos copias ya son iguales, ese es el punto de partida aunque no lo haya registrado la app.
    if (hL === hN && (!base || await huella(base) !== hN)) { await setBase(env, uid, cloud); base = cloud; baseAt = Date.now(); }
    const hB = base ? await huella(base) : null;
    const subir = diff(cloud, local);
    return json({
      ...out, conectado: true, huellaNube: hN, iguales: hL === hN, conBase: !!base, baseAt,
      nubeCambio: base ? hN !== hB : null,
      localCambio: base ? hL !== hB : null,
      cambiosNube: base && hN !== hB ? describe(diff(base, cloud)) : '',
      alSubir: hL !== hN ? describe(subir) : '',
      // Los enlaces de los clientes sólo funcionan en la nube: al bajar no se rompe ninguno.
      alBajar: hL !== hN ? describe({ ...diff(local, cloud), brokenLinks: [] }) : '',
      enlacesRotos: subir.brokenLinks.length,
    });
  }

  if (route === 'POST conectar') {
    const { password } = await readJson(req);
    if (typeof password !== 'string' || !password) throw new HttpError(400, 'Escribí la contraseña de tu cuenta en la nube.');
    const r = await nube(env, null, 'login', 'POST', { email: user.email, password });
    if (r.status !== 200) throw new HttpError(r.status === 429 ? 429 : r.status >= 500 ? 502 : 400, r.data.error || `La nube respondió con un error (${r.status}).`);
    const sid = (r.headers.get('set-cookie') || '').split(';')[0];
    if (!sid.includes('=')) throw new HttpError(502, 'La nube no abrió la sesión. Probá de nuevo.');
    await setCookie(env, uid, sid);
    return json({ ok: true });
  }

  if (route === 'POST desconectar') {
    if (cookie) await nube(env, cookie, 'logout', 'POST').catch(() => {});
    await setCookie(env, uid, null);
    return json({ ok: true });
  }

  if (route === 'POST bajar') {
    const body = await readJson(req);
    const cloud = (await nubeOk(env, uid, cookie, 'sync/datos')).rows;
    const local = await readRows(env, uid);
    await checkShown(body, local, cloud);
    if (await huella(local) === await huella(cloud)) return json({ status: 'nada' });
    const r = await replaceRows(env, uid, local, cloud, 'Antes de bajar de la nube');
    await setBase(env, uid, cloud);
    return json({ status: 'bajado', backup: r.backup });
  }

  if (route === 'POST subir') {
    const body = await readJson(req);
    if (!cookie) throw new HttpError(409, SIN_SESION);
    if (!est.base) throw new HttpError(409, 'Todavía no hay una sincronización registrada: bajá primero de la nube.');
    const local = await readRows(env, uid), hL = await huella(local);
    const cloud = (await nubeOk(env, uid, cookie, 'sync/datos')).rows, hN = await huella(cloud);
    if (hN !== await huella(JSON.parse(est.base))) {
      throw new HttpError(409, 'La nube cambió desde la última sincronización, así que no subí nada para no pisarlo. Bajá primero (eso pisa lo que cambiaste en esta PC: anotalo antes).');
    }
    await checkShown(body, local, cloud);
    if (hL === hN) return json({ status: 'nada' });
    const r = await nubeOk(env, uid, cookie, 'sync/datos', 'POST', { base: hN, rows: local, motivo: 'Antes de subir desde la PC' });
    const after = (await nubeOk(env, uid, cookie, 'sync/datos')).rows;
    if (await huella(after) !== hL) {
      throw new HttpError(500, `La nube NO quedó igual a la copia local. Podés volverla atrás con el respaldo n.º ${r.backup} de la nube.`);
    }
    await setBase(env, uid, after);
    return json({ status: 'subido', backup: r.backup });
  }

  if (route === 'GET respaldos') {
    const enNube = (await nubeOk(env, uid, cookie, 'sync/respaldos')).respaldos;
    return json({ nube: enNube, local: await listBackups(env, uid) });
  }

  if (m === 'GET' && parts[0] === 'respaldos' && parts.length === 3 && ['nube', 'local'].includes(parts[1])) {
    const enNube = parts[1] === 'nube';
    const b = enNube ? await nubeOk(env, uid, cookie, `sync/respaldos/${encodeURIComponent(parts[2])}`) : await getBackup(env, uid, parts[2]);
    const current = enNube ? (await nubeOk(env, uid, cookie, 'sync/datos')).rows : await readRows(env, uid);
    const d = diff(current, b.rows);
    if (!enNube) d.brokenLinks = [];
    const h = await huella(current);
    return json({ id: b.id, motivo: b.motivo, created_at: b.created_at, huella: h, iguales: h === await huella(b.rows), resumen: describe(d) });
  }

  if (route === 'POST restaurar') {
    const body = await readJson(req);
    const motivo = `Antes de restaurar el respaldo n.º ${body.id}`;
    if (body.donde === 'nube') {
      const b = await nubeOk(env, uid, cookie, `sync/respaldos/${encodeURIComponent(String(body.id))}`);
      const r = await nubeOk(env, uid, cookie, 'sync/datos', 'POST', { base: body.huella, rows: b.rows, motivo });
      return json({ status: 'restaurado', backup: r.backup });
    }
    if (body.donde === 'local') {
      const b = await getBackup(env, uid, body.id);
      const current = await readRows(env, uid);
      if (await huella(current) !== body.huella) throw new HttpError(409, cambio('La copia local'));
      const r = await replaceRows(env, uid, current, b.rows, motivo);
      return json({ status: 'restaurado', backup: r.backup });
    }
    throw new HttpError(400, 'Falta indicar dónde está el respaldo.');
  }

  return fail(404, 'Ruta inexistente.');
}
