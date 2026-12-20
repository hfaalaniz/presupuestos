#!/usr/bin/env node
// Sube a la nube el catálogo y los presupuestos locales de un usuario.
// Se niega si la nube cambió desde la última bajada. Sin --confirmar sólo muestra qué cambiaría.
// Con --confirmar respalda la nube en .sync/respaldos/, escribe y verifica.
// Uso: npm run db:subir -- correo@dominio.com [--confirmar]
import { describe, subir } from './sync.mjs';
import { io, run, store, validMail } from './d1-wrangler.mjs';

run(async () => {
  const args = process.argv.slice(2);
  const confirmar = args.includes('--confirmar');
  const [email] = args.filter((a) => !a.startsWith('--'));
  if (args.some((a) => a.startsWith('--') && a !== '--confirmar') || !validMail(email)) {
    console.error('Uso: npm run db:subir -- correo@dominio.com [--confirmar]');
    return 1;
  }
  const mail = email.trim().toLowerCase();
  const r = await subir(io, mail, store, { confirmar });
  if (r.status === 'nada') { console.log('La nube ya está igual a la copia local: no hay nada para subir.'); return 0; }
  console.log(describe(r.diff));
  if (r.status === 'resumen') { console.log('\nNo subí nada. Para subir estos cambios: npm run db:subir -- ' + mail + ' --confirmar'); return 0; }
  console.log(`\nListo: la nube quedó igual a la copia local. Respaldo de cómo estaba antes: ${r.backup}`);
  return 0;
});
