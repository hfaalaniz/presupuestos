// Prueba de punta a punta del catálogo contra el servidor local (npm run dev).
// Uso: node diagnostico/e2e-catalogo.mjs correo clave [puerto]
// Deja el catálogo de ese usuario como estaba: borra lo que agrega y devuelve el precio tocado.
const [mail, pass, port = '8787'] = process.argv.slice(2);
const base = 'http://localhost:' + port;
let cookie = '';
async function call(path, method = 'GET', body) {
  const headers = { origin: base };
  if (method !== 'GET') headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await fetch(base + '/api/' + path, { method, headers, body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}' });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  return { status: res.status, data: await res.json() };
}
const login = await call('login', 'POST', { email: mail, password: pass });
console.log('login ->', login.status);
let list = (await call('catalog')).data.items;
console.log('ítems antes ->', list.length);
if (!list.length) {
  const s = await call('catalog/cargar-base', 'POST');
  console.log('carga base ->', s.status, JSON.stringify(s.data));
  list = (await call('catalog')).data.items;
}
console.log('segunda carga base ->', (await call('catalog/cargar-base', 'POST')).status);
console.log('primeros ->', list.slice(0, 3).map((c) => c.producto + ' / ' + c.d).join(' | '));
console.log('últimos ->', list.slice(-2).map((c) => c.producto + ' / ' + c.d).join(' | '));
console.log('con precio ->', list.filter((c) => c.p !== '').length);
const first = list[0], prev = first.p;
const put = await call('catalog/' + first.id, 'PUT', { item: { ...first, p: '123,5' } });
console.log('precio ->', put.status, put.data.item && put.data.item.p);
const back = await call('catalog/' + first.id, 'PUT', { item: { ...first, p: prev } });
console.log('precio devuelto ->', back.status, JSON.stringify(back.data.item.p));
const add = await call('catalog', 'POST', { item: { producto: 'Prueba', d: 'Ítem de prueba', u: 'u', p: '' } });
console.log('agregar ->', add.status, add.data.item && add.data.item.orden);
console.log('borrar ->', (await call('catalog/' + add.data.item.id, 'DELETE')).status);
console.log('ítems después ->', (await call('catalog')).data.items.length);
for (const f of ['catalogo.js', 'catalogo-base.js', 'catalogo-ui.js']) {
  const r = await fetch(base + '/js/' + f);
  console.log('/js/' + f + ' ->', r.status);
}
