// io de sync.mjs sobre wrangler: 'local' es la base de npm run dev y 'remote' la de producción.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './sync-store.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const store = createStore(join(ROOT, '.sync'));

function wrangler(where, extra) {
  const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'presupuestos', where === 'remote' ? '--remote' : '--local', '--yes', ...extra],
    { cwd: ROOT, encoding: 'utf8', shell: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`wrangler falló (${where}):\n${r.stderr || r.stdout}`);
  return r.stdout;
}
export const io = {
  async query(where, sql) {
    const out = wrangler(where, ['--json', `--command="${sql.replace(/"/g, '\\"')}"`]);
    return JSON.parse(out.slice(out.indexOf('[')))[0].results;
  },
  async exec(where, sql) {
    const dir = mkdtempSync(join(tmpdir(), 'presupuestos-'));
    const file = join(dir, 'sync.sql');
    writeFileSync(file, sql);
    try { wrangler(where, [`--file="${file}"`]); } finally { rmSync(dir, { recursive: true, force: true }); }
  },
};

/** Corre main y muestra los errores sin la traza. */
export async function run(main) {
  try { process.exitCode = (await main()) || 0; }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
export { validMail } from './sync.mjs';
