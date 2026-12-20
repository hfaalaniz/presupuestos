// Prueba de punta a punta del cambio de contraseña contra el servidor local (wrangler dev).
// Uso: node diagnostico/e2e-clave.mjs correo clave-actual [puerto]
import { generatePassword } from '../public/js/password.js';
const [mail, pass, port = '8787'] = process.argv.slice(2);
const base = 'http://localhost:' + port;
async function call(path, body, cookie) {
  const headers = { origin: base, 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(base + '/api/' + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
const a = await call('login', { email: mail, password: pass });
const b = await call('login', { email: mail, password: pass });
console.log('login A', a.status, '· login B', b.status);
const nueva = generatePassword();
const mal = await call('password', { current: 'equivocada-123', next: nueva }, a.cookie);
console.log('actual equivocada ->', mal.status, mal.data.error);
const ok = await call('password', { current: pass, next: nueva }, a.cookie);
console.log('cambio ->', ok.status, JSON.stringify(ok.data));
console.log('sesion A sigue ->', (await call('me', null, a.cookie)).status);
console.log('sesion B cerrada ->', (await call('me', null, b.cookie)).status);
console.log('login con la vieja ->', (await call('login', { email: mail, password: pass })).status);
console.log('login con la nueva ->', (await call('login', { email: mail, password: nueva })).status);
const page = await fetch(base + '/js/password.js');
console.log('/js/password.js servido ->', page.status, page.headers.get('content-type'));
