// Copia del catálogo y los presupuestos de un usuario entre la base local y la nube.
// io.query(where, sql) devuelve filas e io.exec(where, sql) ejecuta; where es 'local' o 'remote'.
// store guarda la foto de la nube de la última sincronización y los respaldos (sync-store.mjs).
// Los scripts db-bajar, db-subir y db-restaurar sólo conectan esto con wrangler.
import { TABLES, buildLocalSql, fingerprint, sqlValue } from './db-bajar-sql.mjs';
import { describe, diff, isEmpty } from '../src/sync-core.js';

export { describe, diff, isEmpty };

export class SyncError extends Error {}

// Estricto a propósito: el correo termina dentro del SQL que va por la consola a wrangler.
export const validMail = (s) => typeof s === 'string' && /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(s);

export async function userId(io, where, mail) {
  const r = await io.query(where, `SELECT id FROM users WHERE email = ${sqlValue(mail)}`);
  return r[0] ? r[0].id : null;
}
async function needUser(io, where, mail) {
  if (!validMail(mail)) throw new SyncError(`Correo no válido: ${mail}`);
  const id = await userId(io, where, mail);
  if (!id) {
    throw new SyncError(where === 'local'
      ? `No existe ${mail} en la base local. Crealo con: npm run user:add -- ${mail} "Nombre"`
      : `No existe ${mail} en la nube.`);
  }
  return id;
}
export async function readAll(io, where, mail) {
  const rows = {};
  for (const [t, cols] of Object.entries(TABLES)) {
    rows[t] = await io.query(where, `SELECT ${cols.join(', ')} FROM ${t} WHERE user_id = (SELECT id FROM users WHERE email = ${sqlValue(mail)})`);
  }
  return rows;
}

/** Nube → local. Guarda la foto de la nube para que db:subir sepa si cambió después. */
export async function bajar(io, mail, store) {
  await needUser(io, 'remote', mail);
  const localId = await needUser(io, 'local', mail);
  const remote = await readAll(io, 'remote', mail);
  await io.exec('local', buildLocalSql(remote, localId));
  const local = await readAll(io, 'local', mail);
  if (fingerprint(local) !== fingerprint(remote)) throw new SyncError('La copia local NO quedó igual a la nube. Volvé a correr el comando.');
  store.saveSnapshot(mail, remote);
  return { catalog: local.catalog.length, budgets: local.budgets.length };
}

/**
 * Local → nube. Se niega si la nube cambió desde la última sincronización. Sin confirmar sólo
 * devuelve el resumen. Con confirmar respalda la nube, escribe y verifica.
 */
export async function subir(io, mail, store, { confirmar = false } = {}) {
  const remoteId = await needUser(io, 'remote', mail);
  await needUser(io, 'local', mail);
  const snap = store.loadSnapshot(mail);
  if (!snap) throw new SyncError(`No hay registro de una bajada para ${mail}. Corré primero npm run db:bajar -- ${mail}: hace falta saber cómo estaba la nube.`);
  const remote = await readAll(io, 'remote', mail);
  if (fingerprint(remote) !== fingerprint(snap)) {
    throw new SyncError(`La nube cambió desde la última sincronización, así que no subo nada para no pisarlo:\n${describe(diff(snap, remote))}\n`
      + 'Para seguir, bajá con npm run db:bajar (eso pisa lo que cambiaste en local: anotalo antes) y repetí los cambios.');
  }
  const local = await readAll(io, 'local', mail);
  const d = diff(remote, local);
  if (isEmpty(d)) return { status: 'nada', diff: d };
  if (!confirmar) return { status: 'resumen', diff: d };
  const sql = buildLocalSql(local, remoteId);
  const backup = store.saveBackup(mail, remote);
  // Otra mirada justo antes de escribir, por si alguien tocó el sitio mientras tanto.
  if (fingerprint(await readAll(io, 'remote', mail)) !== fingerprint(snap)) {
    throw new SyncError('La nube cambió mientras preparaba la subida. No subí nada. Volvé a intentar.');
  }
  await io.exec('remote', sql);
  const after = await readAll(io, 'remote', mail);
  if (fingerprint(after) !== fingerprint(local)) {
    throw new SyncError(`La nube NO quedó igual a la copia local. Para volverla al estado anterior: npm run db:restaurar -- "${backup}" --confirmar`);
  }
  store.saveSnapshot(mail, after);
  return { status: 'subido', diff: d, backup };
}

/** Vuelve la nube al estado de un respaldo. Antes respalda el estado actual. */
export async function restaurar(io, file, store, { confirmar = false } = {}) {
  const b = store.loadBackup(file);
  if (!validMail(b.mail)) throw new SyncError(`${file} no es un respaldo válido: el correo no es válido.`);
  const remoteId = await needUser(io, 'remote', b.mail);
  const remote = await readAll(io, 'remote', b.mail);
  const d = diff(remote, b.rows);
  if (isEmpty(d)) return { status: 'nada', diff: d, mail: b.mail };
  if (!confirmar) return { status: 'resumen', diff: d, mail: b.mail };
  const sql = buildLocalSql(b.rows, remoteId);
  const backup = store.saveBackup(b.mail, remote);
  await io.exec('remote', sql);
  const after = await readAll(io, 'remote', b.mail);
  if (fingerprint(after) !== fingerprint(b.rows)) throw new SyncError(`La nube NO quedó igual al respaldo. El estado de antes de restaurar está en "${backup}".`);
  return { status: 'restaurado', diff: d, backup, mail: b.mail };
}
