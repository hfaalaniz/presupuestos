// Archivos de la sincronización, en .sync/ (fuera de git):
//   .sync/<correo>.json            foto de la nube en la última bajada o subida
//   .sync/respaldos/<correo>_<fecha>.json   la nube tal como estaba antes de cada subida o restauración
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const safe = (mail) => mail.replace(/[^\w.@-]+/g, '_');
const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export function createStore(dir) {
  const snapFile = (mail) => join(dir, `${safe(mail)}.json`);
  return {
    loadSnapshot(mail) {
      const f = snapFile(mail);
      return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).rows : null;
    },
    saveSnapshot(mail, rows) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(snapFile(mail), JSON.stringify({ mail, at: new Date().toISOString(), rows }));
    },
    saveBackup(mail, rows) {
      const bdir = join(dir, 'respaldos');
      mkdirSync(bdir, { recursive: true });
      let f = join(bdir, `${safe(mail)}_${stamp()}.json`);
      for (let i = 2; existsSync(f); i++) f = join(bdir, `${safe(mail)}_${stamp()}_${i}.json`);
      writeFileSync(f, JSON.stringify({ mail, at: new Date().toISOString(), rows }, null, 1));
      return resolve(f);
    },
    loadBackup(file) {
      const b = JSON.parse(readFileSync(file, 'utf8'));
      if (!b || typeof b.mail !== 'string' || !b.rows || !Array.isArray(b.rows.catalog) || !Array.isArray(b.rows.budgets)) {
        throw new Error(`${file} no es un respaldo válido.`);
      }
      return b;
    },
  };
}
