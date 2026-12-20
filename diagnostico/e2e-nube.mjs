// Prueba de punta a punta de la pantalla Nube con dos «wrangler dev» reales: uno hace de copia
// local (con NUBE_URL apuntando al otro) y el otro de nube. Cada uno con su carpeta de datos
// (--persist-to), así no toca la base local de trabajo ni producción.
// Uso: node diagnostico/e2e-nube.mjs puertoLocal puertoNube correo clave
// Los dos servidores tienen que estar corriendo y el usuario existir en las dos bases con esa clave.
// En lugar del puerto de la nube puede ir una dirección completa (la nube real: ver e2e-nube-prod.mjs).
const [pl, pn, mail, pass] = process.argv.slice(2);
const LOCAL = 'http://localhost:' + pl, NUBE = /^https?:\/\//.test(pn) ? pn.replace(/\/$/, '') : 'http://localhost:' + pn;
let fails = 0;
function check(name, ok, extra = '') {
  if (!ok) fails++;
  console.log((ok ? 'ok    ' : 'FALLA ') + name + (extra ? ' -> ' + extra : ''));
}
function client(base) {
  let cookie = '';
  return async (path, method = 'GET', body) => {
    const headers = { origin: base };
    if (method !== 'GET') headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    const res = await fetch(base + '/api/' + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}
const L = client(LOCAL), N = client(NUBE);
const shown = (st) => ({ huellaNube: st.huellaNube, huellaLocal: st.huellaLocal });
const estado = async () => (await L('nube/estado')).data;

check('archivo de la pantalla servido', (await fetch(LOCAL + '/js/nube-ui.js')).status === 200);
const ll = await L('login', 'POST', { email: mail, password: pass });
check('login local con la nube activa', ll.status === 200 && ll.data.nube === true, JSON.stringify(ll.data));
const ln = await N('login', 'POST', { email: mail, password: pass });
check('login en la nube, sin pantalla Nube', ln.status === 200 && ln.data.nube === false, JSON.stringify(ln.data));

check('sin conectar', (await estado()).conectado === false);
const bad = await L('nube/conectar', 'POST', { password: 'clave-equivocada-123' });
check('clave mala: 400, no 401', bad.status === 400, bad.data.error);
const good = await L('nube/conectar', 'POST', { password: pass });
check('conectar', good.status === 200, JSON.stringify(good.data));

// Datos en la «nube»: catálogo base, un precio y un presupuesto con enlace.
check('carga base en la nube', (await N('catalog/cargar-base', 'POST')).status === 201);
const items = (await N('catalog')).data.items;
await N('catalog/' + items[0].id, 'PUT', { item: { ...items[0], p: '500' } });
const blank = { items: [{ d: 'Nodo', q: '1', u: 'u', p: '10' }], alcance: [], noIncl: [], cargo: [], cond: [], numero: 'E2E-1', titulo: 'Prueba nube' };
const b = (await N('budgets', 'POST', { data: blank })).data;
check('enlace en la nube', (await N('budgets/' + b.id + '/share', 'POST')).status === 200);

let st = await estado();
check('primera vez: distintas y sin base', st.conectado && !st.iguales && !st.conBase, st.alBajar.replace(/\n/g, ' | '));
const up0 = await L('nube/subir', 'POST', shown(st));
check('subir sin base: 409', up0.status === 409, up0.data.error);
const down = await L('nube/bajar', 'POST', shown(st));
check('bajar', down.status === 200 && down.data.status === 'bajado', JSON.stringify(down.data));
st = await estado();
check('iguales después de bajar', st.iguales === true && st.conBase === true);
check('catálogo bajado', (await L('catalog')).data.items.length === items.length);

const li = (await L('catalog')).data.items.find((c) => c.id === items[0].id);
await L('catalog/' + li.id, 'PUT', { item: { ...li, p: '650' } });
st = await estado();
check('cambio en esta PC', st.localCambio === true && st.nubeCambio === false, st.alSubir.replace(/\n/g, ' | '));
const up = await L('nube/subir', 'POST', shown(st));
check('subir', up.status === 200 && up.data.status === 'subido', JSON.stringify(up.data));
check('la nube tiene el precio nuevo', (await N('catalog')).data.items.find((c) => c.id === li.id).p === '650');
check('iguales después de subir', (await estado()).iguales === true);

const ni = (await N('catalog')).data.items[1];
await N('catalog/' + ni.id, 'PUT', { item: { ...ni, p: '77' } });
await L('catalog/' + li.id, 'PUT', { item: { ...li, p: '1' } });
st = await estado();
check('la nube cambió', st.nubeCambio === true && st.localCambio === true, st.cambiosNube.replace(/\n/g, ' | '));
const up2 = await L('nube/subir', 'POST', shown(st));
check('subir con la nube cambiada: 409', up2.status === 409, up2.data.error);
check('la nube no cambió', (await N('catalog')).data.items.find((c) => c.id === li.id).p === '650');
const down2 = await L('nube/bajar', 'POST', shown(st));
check('bajar pisa lo local', down2.status === 200 && (await estado()).iguales === true);

await L('budgets/' + b.id, 'DELETE');
st = await estado();
check('aviso de enlace roto', st.enlacesRotos === 1 && /ATENCIÓN/.test(st.alSubir), st.alSubir.replace(/\n/g, ' | '));
check('bajar sin aviso de enlaces', !/ATENCIÓN/.test(st.alBajar));
await L('nube/bajar', 'POST', shown(st));

const bks = (await L('nube/respaldos')).data;
check('respaldos', bks.nube.length === 1 && bks.local.length === 3, `nube ${bks.nube.length}, local ${bks.local.length}`);
const p = (await L('nube/respaldos/nube/' + bks.nube[0].id)).data;
check('vista previa del respaldo de la nube', p.iguales === false, (p.resumen || '').replace(/\n/g, ' | '));
const rest = await L('nube/restaurar', 'POST', { donde: 'nube', id: bks.nube[0].id, huella: p.huella });
check('restaurar la nube', rest.status === 200, JSON.stringify(rest.data));
check('la nube volvió al precio de antes', (await N('catalog')).data.items.find((c) => c.id === li.id).p === '500');
st = await estado();
check('después de restaurar, la nube cambió', st.nubeCambio === true);
await L('nube/bajar', 'POST', shown(st));
check('iguales al final', (await estado()).iguales === true);

check('desconectar', (await L('nube/desconectar', 'POST')).status === 200 && (await estado()).conectado === false);
console.log(fails ? `\n${fails} FALLAS` : '\nTodo ok');
process.exitCode = fails ? 1 : 0;
