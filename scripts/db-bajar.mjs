#!/usr/bin/env node
// Copia de la nube a la base local el catálogo y los presupuestos de un usuario.
// En la nube sólo lee. En local reemplaza los de ese usuario (por correo); no toca su clave ni sus sesiones.
// Uso: npm run db:bajar -- correo@dominio.com
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TABLES, buildLocalSql, fingerprint, sqlValue } from './db-bajar-sql.mjs';

const args = process.argv.slice(2);
const [email] = args.filter((a) => !a.startsWith('--'));
if (args.some((a) => a.startsWith('--')) || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Uso: npm run db:bajar -- correo@dominio.com');
  process.exit(1);
}
const mail = email.trim().toLowerCase();

function wrangler(where, extra) {
  const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'presupuestos', where, '--yes', ...extra], { encoding: 'utf8', shell: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(r.status || 1); }
  return r.stdout;
}
function query(where, sql) {
  const out = wrangler(where, ['--json', `--command="${sql.replace(/"/g, '\\"')}"`]);
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
const userSql = `SELECT id FROM users WHERE email = ${sqlValue(mail)}`;
function readAll(where) {
  const rows = {};
  for (const [t, cols] of Object.entries(TABLES)) {
    rows[t] = query(where, `SELECT ${cols.join(', ')} FROM ${t} WHERE user_id = (${userSql})`);
  }
  return rows;
}

const remoteUser = query('--remote', userSql)[0];
if (!remoteUser) { console.error(`No existe ${mail} en la nube.`); process.exit(1); }
const localUser = query('--local', userSql)[0];
if (!localUser) { console.error(`No existe ${mail} en la base local. Crealo con: npm run user:add -- ${mail} "Nombre"`); process.exit(1); }

const remote = readAll('--remote');
console.log(`Nube: ${remote.catalog.length} ítems de catálogo y ${remote.budgets.length} presupuestos.`);

const dir = mkdtempSync(join(tmpdir(), 'presupuestos-'));
const file = join(dir, 'bajar.sql');
writeFileSync(file, buildLocalSql(remote, localUser.id));
try { wrangler('--local', [`--file="${file}"`]); } finally { rmSync(dir, { recursive: true, force: true }); }

const local = readAll('--local');
if (fingerprint(local) !== fingerprint(remote)) {
  console.error('La copia local NO quedó igual a la nube. Volvé a correr el comando.');
  process.exit(1);
}
console.log(`Listo: la base local de ${mail} quedó igual a la nube (${local.catalog.length} ítems, ${local.budgets.length} presupuestos).`);
