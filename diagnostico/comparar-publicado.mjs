// Compara byte a byte cada archivo de public/ con lo que sirve el sitio publicado.
// index.html se pide como «/». Uso: node diagnostico/comparar-publicado.mjs [url]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.argv[2] || 'https://presupuestos.hfaalaniz.workers.dev').replace(/\/$/, '');
const PUB = fileURLToPath(new URL('../public/', import.meta.url));
const files = (d) => readdirSync(d).flatMap((n) => statSync(join(d, n)).isDirectory() ? files(join(d, n)) : [join(d, n)]);
let fails = 0, n = 0;
for (const f of files(PUB)) {
  const rel = relative(PUB, f).split('\\').join('/');
  if (rel === '_headers' || rel === '_redirects') continue;
  const path = rel === 'index.html' ? '/' : '/' + rel;
  const res = await fetch(BASE + path, { cache: 'no-store' });
  const got = Buffer.from(await res.arrayBuffer());
  const same = res.ok && got.equals(readFileSync(f));
  n++;
  if (!same) { fails++; console.log('DISTINTO ' + path + ' (' + res.status + ')'); }
}
console.log(fails ? fails + ' de ' + n + ' distintos' : 'Los ' + n + ' archivos coinciden');
process.exitCode = fails ? 1 : 0;
