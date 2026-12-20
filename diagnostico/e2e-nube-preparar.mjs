// Prepara las dos bases de prueba de e2e-nube.mjs: las borra, aplica las migraciones y crea el
// usuario con la clave dada. Sólo en .wrangler/e2e-local y .wrangler/e2e-nube (fuera de git):
// no toca la base local de trabajo (.wrangler/state) ni producción.
// Uso: node diagnostico/e2e-nube-preparar.mjs correo clave
import { spawnSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ITERATIONS } from '../src/auth.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [mail, pass] = process.argv.slice(2);
if (!/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(mail || '') || !pass) {
  console.error('Uso: node diagnostico/e2e-nube-preparar.mjs correo clave');
  process.exit(1);
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const wr = (args) => {
  const r = spawnSync('npx', ['wrangler', ...args], { cwd: ROOT, encoding: 'utf8', shell: true });
  if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(1); }
};
for (const name of ['e2e-local', 'e2e-nube']) {
  const dir = join('.wrangler', name);
  rmSync(join(ROOT, dir), { recursive: true, force: true });
  wr(['d1', 'migrations', 'apply', 'presupuestos', '--local', '--persist-to', dir]);
  const salt = randomBytes(16), hash = pbkdf2Sync(pass, salt, ITERATIONS, 32, 'sha256');
  const file = join(ROOT, dir, 'usuario.sql');
  writeFileSync(file, `INSERT INTO users (id, email, name, pass_hash, pass_salt, iterations, created_at) VALUES (${q(randomUUID())}, ${q(mail)}, 'Prueba', ${q(hash.toString('base64'))}, ${q(salt.toString('base64'))}, ${ITERATIONS}, ${Date.now()});\n`);
  wr(['d1', 'execute', 'presupuestos', '--local', '--persist-to', dir, '--yes', `--file="${file}"`]);
  console.log(`Lista ${dir}`);
}
