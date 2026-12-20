// Prepara y limpia la prueba de la pantalla Nube contra la NUBE REAL (producción), con un usuario
// temporal. La copia local de la prueba es un «wrangler dev» aparte con --persist-to .wrangler/e2e-local,
// así no toca la base local de trabajo.
// Uso:
//   node diagnostico/e2e-nube-prod.mjs preparar correo-real
//   (wrangler dev en el 8789 con --persist-to .wrangler/e2e-local, y
//    node diagnostico/e2e-nube.mjs 8789 https://presupuestos.hfaalaniz.workers.dev prueba-nube@local.test CLAVE)
//   node diagnostico/e2e-nube-prod.mjs limpiar correo-real
// preparar guarda la huella de los datos del usuario real; limpiar borra al temporal de la nube y
// confirma que esa huella no cambió.
import { spawnSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ITERATIONS } from '../src/auth.js';
import { huella } from '../src/sync-core.js';
import { sqlValue } from '../scripts/db-bajar-sql.mjs';
import { ROOT, io } from '../scripts/d1-wrangler.mjs';
import { readAll } from '../scripts/sync.mjs';

const [modo, REAL] = process.argv.slice(2);
const TMP = 'prueba-nube@local.test';
const DIR = join('.wrangler', 'e2e-local');
const ESTADO = join(ROOT, '.wrangler', 'e2e-nube-prod.json');
let fails = 0;
const ok = (cond, t) => { console.log((cond ? 'ok    ' : 'FALLA ') + t); if (!cond) fails++; };
if (!['preparar', 'limpiar'].includes(modo) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(REAL || '') || REAL === TMP) {
  console.error('Uso: node diagnostico/e2e-nube-prod.mjs preparar|limpiar correo-real');
  process.exit(1);
}
const userSql = (pass) => {
  const salt = randomBytes(16), hash = pbkdf2Sync(pass, salt, ITERATIONS, 32, 'sha256');
  return `INSERT INTO users (id, email, name, pass_hash, pass_salt, iterations, created_at) VALUES (${sqlValue(randomUUID())}, ${sqlValue(TMP)}, 'Prueba', ${sqlValue(hash.toString('base64'))}, ${sqlValue(salt.toString('base64'))}, ${ITERATIONS}, ${Date.now()});\n`;
};
const tmpUsers = async () => (await io.query('remote', `SELECT COUNT(*) AS n FROM users WHERE email = ${sqlValue(TMP)}`))[0].n;

if (modo === 'preparar') {
  ok((await tmpUsers()) === 0, 'el usuario temporal no existe en la nube');
  if (fails) process.exit(1);
  const real = await huella(await readAll(io, 'remote', REAL));
  const pass = randomBytes(18).toString('base64url');
  writeFileSync(ESTADO, JSON.stringify({ real, pass }));
  await io.exec('remote', userSql(pass));
  ok((await tmpUsers()) === 1, 'usuario temporal creado en la nube');

  rmSync(join(ROOT, DIR), { recursive: true, force: true });
  const wr = (args) => spawnSync('npx', ['wrangler', ...args], { cwd: ROOT, encoding: 'utf8', shell: true });
  ok(wr(['d1', 'migrations', 'apply', 'presupuestos', '--local', '--persist-to', DIR]).status === 0, 'base local de prueba con las migraciones');
  const file = join(ROOT, DIR, 'usuario.sql');
  writeFileSync(file, userSql(pass));
  ok(wr(['d1', 'execute', 'presupuestos', '--local', '--persist-to', DIR, '--yes', `--file="${file}"`]).status === 0, 'usuario temporal en la base local de prueba');
  console.log('\nClave del usuario temporal: ' + pass);
} else {
  if (!existsSync(ESTADO)) { console.error('Falta ' + ESTADO + ': corré antes «preparar».'); process.exit(1); }
  const { real } = JSON.parse(readFileSync(ESTADO, 'utf8'));
  const id = `(SELECT id FROM users WHERE email = ${sqlValue(TMP)})`;
  await io.exec('remote', ['catalog', 'budgets', 'sessions', 'sync_backups', 'sync_estado']
    .map((t) => `DELETE FROM ${t} WHERE user_id = ${id};`).join('\n')
    + `\nDELETE FROM login_attempts WHERE key = ${sqlValue('e:' + TMP)} OR key LIKE ${sqlValue('ue:' + TMP + '|%')};`
    + `\nDELETE FROM users WHERE email = ${sqlValue(TMP)};\n`);
  ok((await tmpUsers()) === 0, 'usuario temporal borrado de la nube');
  const left = await io.query('remote', `SELECT (SELECT COUNT(*) FROM sync_backups WHERE user_id NOT IN (SELECT id FROM users)) + (SELECT COUNT(*) FROM sync_estado WHERE user_id NOT IN (SELECT id FROM users)) + (SELECT COUNT(*) FROM catalog WHERE user_id NOT IN (SELECT id FROM users)) + (SELECT COUNT(*) FROM budgets WHERE user_id NOT IN (SELECT id FROM users)) AS n`);
  ok(left[0].n === 0, 'no quedaron filas huérfanas');
  ok((await huella(await readAll(io, 'remote', REAL))) === real, `los datos de ${REAL} en la nube no cambiaron`);
  rmSync(ESTADO, { force: true });
}
console.log(fails ? `\n${fails} FALLAS` : '\nTodo ok');
process.exitCode = fails ? 1 : 0;
