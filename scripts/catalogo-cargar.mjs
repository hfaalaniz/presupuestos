#!/usr/bin/env node
// Carga los ítems base del catálogo (LoRa Bombas y Trapezoide, sin precios) a un usuario,
// lo mismo que el botón de la pantalla Catálogo, y sólo si su catálogo está vacío.
// Uso: npm run catalogo:cargar -- correo@dominio.com [--remote]
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CATALOGO_BASE } from '../public/js/catalogo-base.js';

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const unknown = args.filter((a) => a.startsWith('--') && a !== '--remote');
const [email] = args.filter((a) => !a.startsWith('--'));
if (unknown.length || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Uso: npm run catalogo:cargar -- correo@dominio.com [--remote]');
  process.exit(1);
}

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const mail = email.trim().toLowerCase();
const now = Date.now();
// Todas las filas de esta carga llevan el mismo created_at: un catálogo previo (otra fecha) la frena entera.
const sql = CATALOGO_BASE.map((c, i) => `INSERT INTO catalog (id, user_id, producto, seccion, d, x, u, p, orden, created_at, updated_at)
SELECT ${q(randomUUID())}, u.id, ${q(c.producto)}, ${q(c.seccion)}, ${q(c.d)}, ${q(c.x)}, ${q(c.u)}, ${q(c.p)}, ${i + 1}, ${now}, ${now}
FROM users u WHERE u.email = ${q(mail)}
  AND NOT EXISTS (SELECT 1 FROM catalog c WHERE c.user_id = u.id AND c.created_at <> ${now});`).join('\n') + '\n';

function wrangler(extra) {
  return spawnSync('npx', ['wrangler', 'd1', 'execute', 'presupuestos', remote ? '--remote' : '--local', '--yes', ...extra], { encoding: 'utf8', shell: true });
}
function count() {
  const r = wrangler(['--json', `--command="SELECT (SELECT count(*) FROM users WHERE email = ${q(mail)}) AS usuario, (SELECT count(*) FROM catalog WHERE user_id = (SELECT id FROM users WHERE email = ${q(mail)})) AS items"`]);
  if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(r.status || 1); }
  const row = JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))[0].results[0];
  return row;
}

const before = count();
if (!before.usuario) { console.error(`No existe el usuario ${mail} (${remote ? 'producción' : 'local'}).`); process.exit(1); }
if (before.items) { console.log(`${mail} ya tiene ${before.items} ítems en el catálogo: no cargo nada.`); process.exit(0); }

const dir = mkdtempSync(join(tmpdir(), 'presupuestos-'));
const file = join(dir, 'catalogo.sql');
writeFileSync(file, sql);
const r = wrangler([`--file="${file}"`]);
rmSync(dir, { recursive: true, force: true });
if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(r.status || 1); }
const after = count();
console.log(`Listo: ${after.items} ítems cargados a ${mail} (${remote ? 'producción' : 'local'}).`);
if (after.items !== CATALOGO_BASE.length) { console.error(`Se esperaban ${CATALOGO_BASE.length}.`); process.exit(1); }
