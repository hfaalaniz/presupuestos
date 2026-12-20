// Prueba de punta a punta de db:bajar / db:subir / db:restaurar contra la NUBE REAL y la base local,
// con un usuario temporal que se crea y se borra. Antes y después compara la huella de los datos
// de otro usuario (el real) para confirmar que no se tocaron.
// Uso: node diagnostico/e2e-sync.mjs correo-real
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fingerprint, sqlValue } from '../scripts/db-bajar-sql.mjs';
import { ROOT, io, store } from '../scripts/d1-wrangler.mjs';
import { bajar, describe, readAll, restaurar, subir } from '../scripts/sync.mjs';

const REAL = process.argv[2];
const TMP = 'prueba-sync@local.test';
const step = (t) => console.log('\n== ' + t);
const ok = (cond, t) => { console.log((cond ? 'ok    ' : 'FALLA ') + t); if (!cond) process.exitCode = 1; };
const npm = (...a) => spawnSync('npm', ['run', ...a], { cwd: ROOT, encoding: 'utf8', shell: true });
const del = (where) => io.exec(where, ['catalog', 'budgets', 'sessions'].map((t) => `DELETE FROM ${t} WHERE user_id IN (SELECT id FROM users WHERE email = ${sqlValue(TMP)});`).join('\n') + `\nDELETE FROM users WHERE email = ${sqlValue(TMP)};\n`);
const price = async (where, d) => (await io.query(where, `SELECT p FROM catalog WHERE d = ${sqlValue(d)} AND user_id = (SELECT id FROM users WHERE email = ${sqlValue(TMP)})`))[0]?.p;
const ITEM = 'Nodo de campo LoRa';

const realBefore = fingerprint(await readAll(io, 'remote', REAL));
const backups = [];
try {
  step('usuario temporal en las dos bases, catálogo base en la nube');
  ok(npm('user:add', '--', TMP, 'Prueba', '--generar', '--remote').status === 0, 'usuario en la nube');
  ok(npm('user:add', '--', TMP, 'Prueba', '--generar').status === 0, 'usuario local');
  ok(npm('catalogo:cargar', '--', TMP, '--remote').status === 0, 'catálogo base en la nube');

  step('subir sin bajada previa');
  try { await subir(io, TMP, store, { confirmar: true }); ok(false, 'tenía que negarse'); } catch (e) { ok(/db:bajar/.test(e.message), 'se niega: ' + e.message.split('\n')[0]); }

  step('bajar');
  const b = await bajar(io, TMP, store);
  ok(b.catalog === 28, `local con ${b.catalog} ítems`);

  step('cambio local y resumen sin --confirmar');
  await io.exec('local', `UPDATE catalog SET p = '777' WHERE d = ${sqlValue(ITEM)} AND user_id = (SELECT id FROM users WHERE email = ${sqlValue(TMP)});`);
  const r1 = await subir(io, TMP, store);
  console.log(describe(r1.diff));
  ok(r1.status === 'resumen', 'sólo resumen');
  ok((await price('remote', ITEM)) === '', 'la nube sigue sin precio');

  step('subir con --confirmar');
  const r2 = await subir(io, TMP, store, { confirmar: true });
  backups.push(r2.backup);
  ok(r2.status === 'subido', 'subido; respaldo en ' + r2.backup);
  ok((await price('remote', ITEM)) === '777', 'la nube tiene el precio nuevo');
  ok(fingerprint(await readAll(io, 'remote', TMP)) === fingerprint(await readAll(io, 'local', TMP)), 'nube igual a local');
  ok((await subir(io, TMP, store, { confirmar: true })).status === 'nada', 'repetir: nada para subir');

  step('la nube cambia por otro lado: subir se niega');
  await io.exec('remote', `UPDATE catalog SET p = '1' WHERE d = 'Central LoRa USB' AND user_id = (SELECT id FROM users WHERE email = ${sqlValue(TMP)});`);
  await io.exec('local', `UPDATE catalog SET p = '888' WHERE d = ${sqlValue(ITEM)} AND user_id = (SELECT id FROM users WHERE email = ${sqlValue(TMP)});`);
  try { await subir(io, TMP, store, { confirmar: true }); ok(false, 'tenía que negarse'); } catch (e) { ok(/La nube cambió/.test(e.message) && /Central LoRa USB/.test(e.message), 'se niega y nombra el cambio'); }
  ok((await price('remote', ITEM)) === '777', 'la nube no se tocó');

  step('restaurar el respaldo');
  const prev = await restaurar(io, r2.backup, store);
  ok(prev.status === 'resumen', 'sin --confirmar sólo resumen');
  const r3 = await restaurar(io, r2.backup, store, { confirmar: true });
  backups.push(r3.backup);
  ok(r3.status === 'restaurado', 'restaurado');
  ok((await price('remote', ITEM)) === '' && (await price('remote', 'Central LoRa USB')) === '', 'la nube volvió a estar sin precios');
} catch (e) {
  ok(false, 'error: ' + e.message);
} finally {
  step('limpieza');
  await del('remote'); await del('local');
  ok(!(await io.query('remote', `SELECT 1 FROM users WHERE email = ${sqlValue(TMP)}`)).length, 'usuario temporal borrado de la nube');
  ok(!(await io.query('local', `SELECT 1 FROM users WHERE email = ${sqlValue(TMP)}`)).length, 'usuario temporal borrado de local');
  for (const f of [...backups, join(ROOT, '.sync', `${TMP}.json`)]) if (f && existsSync(f)) rmSync(f);
  ok(fingerprint(await readAll(io, 'remote', REAL)) === realBefore, `los datos de ${REAL} en la nube no cambiaron`);
}
