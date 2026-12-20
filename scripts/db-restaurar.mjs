#!/usr/bin/env node
// Vuelve la nube al estado de un respaldo de .sync/respaldos/ (los deja db:subir).
// Sin --confirmar sólo muestra qué cambiaría. Antes de escribir respalda el estado actual.
// Uso: npm run db:restaurar -- .sync/respaldos/archivo.json [--confirmar]
import { describe, restaurar } from './sync.mjs';
import { io, run, store } from './d1-wrangler.mjs';

run(async () => {
  const args = process.argv.slice(2);
  const confirmar = args.includes('--confirmar');
  const [file] = args.filter((a) => !a.startsWith('--'));
  if (args.some((a) => a.startsWith('--') && a !== '--confirmar') || !file) {
    console.error('Uso: npm run db:restaurar -- .sync/respaldos/archivo.json [--confirmar]');
    return 1;
  }
  const r = await restaurar(io, file, store, { confirmar });
  if (r.status === 'nada') { console.log('La nube ya está igual al respaldo: no hay nada para restaurar.'); return 0; }
  console.log(describe(r.diff));
  if (r.status === 'resumen') { console.log(`\nNo cambié nada. Para restaurar: npm run db:restaurar -- "${file}" --confirmar`); return 0; }
  console.log(`\nListo: la nube volvió al respaldo. El estado de antes quedó en: ${r.backup}`);
  console.log(`Para traerlo a tu PC: npm run db:bajar -- ${r.mail}`);
  return 0;
});
