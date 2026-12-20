#!/usr/bin/env node
// Copia de la nube a la base local el catálogo y los presupuestos de un usuario.
// En la nube sólo lee. En local reemplaza los de ese usuario (por correo); no toca su clave ni sus sesiones.
// Guarda en .sync/ cómo estaba la nube, para que db:subir sepa si cambió después.
// Uso: npm run db:bajar -- correo@dominio.com
import { bajar } from './sync.mjs';
import { io, run, store, validMail } from './d1-wrangler.mjs';

run(async () => {
  const args = process.argv.slice(2);
  const [email] = args.filter((a) => !a.startsWith('--'));
  if (args.some((a) => a.startsWith('--')) || !validMail(email)) { console.error('Uso: npm run db:bajar -- correo@dominio.com'); return 1; }
  const mail = email.trim().toLowerCase();
  const r = await bajar(io, mail, store);
  console.log(`Listo: la base local de ${mail} quedó igual a la nube (${r.catalog} ítems, ${r.budgets} presupuestos).`);
  return 0;
});
