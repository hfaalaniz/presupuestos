// Mutaciones del cambio de contraseña, del generador, del catálogo y de la sincronización (db:bajar, db:subir, db:restaurar y la pantalla Nube). Nunca toca los archivos reales:
// cada mutación corre en su propia copia (diagnostico/copias/), de a 3 en paralelo, con
// corte en la primera falla y un testigo sin mutar que corre en bucle. Si el testigo falla
// una sola vez, la corrida no vale.
// Uso: node diagnostico/mutar.mjs [--autoprueba]
// --autoprueba verifica el corredor: una mutación inofensiva tiene que SOBREVIVIR y el testigo,
// saboteado a propósito, tiene que invalidar la corrida (salida 3).
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COPIES = join(ROOT, 'diagnostico', 'copias');
const PARALLEL = 3;
const TIMEOUT_MS = 60000;
const PARTS = ['src', 'public/js', 'scripts', 'test', 'migrations', 'package.json'];

const M = (name, file, from, to) => ({ name, file, from, to });
const MUTATIONS = [
  M('no verifica la contraseña actual', 'src/auth.js', '  if (!sameBytes(derived, unb64(row.pass_hash))) {\n    await recordFailure', '  if (false) {\n    await recordFailure'),
  M('no cuenta los fallos de la actual', 'src/auth.js', "    await recordFailure(env, keys, now);\n    return { status: 400", "    return { status: 400"),
  M('bloqueo propio, no el del login', 'src/auth.js', "const keys = [['ue', `ue:${mail}|${ip}`], ['e', `e:${mail}`]];", "const keys = [['ue', `cp:${mail}|${ip}`], ['e', `cpe:${mail}`]];"),
  M('no mira el bloqueo', 'src/auth.js', "  if (await isLocked(env, keys, now)) {\n    return { status: 429, error: 'Demasiados intentos fallidos. Esperá 15 minutos y volvé a probar.' };\n  }\n  if (typeof next", "  if (typeof next"),
  M('acepta claves cortas', 'src/auth.js', 'next.length < MIN_PASSWORD', 'next.length < 1'),
  M('no exige que sea texto', 'src/auth.js', "typeof next !== 'string' || next.length", 'next.length'),
  M('acepta la misma clave', 'src/auth.js', "  if (next === current) return", "  if (false) return"),
  M('no cierra las otras sesiones', 'src/auth.js', "'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?'", "'DELETE FROM sessions WHERE 0 = ? AND token_hash <> ?'"),
  M('cierra también la sesión actual', 'src/auth.js', "'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?'", "'DELETE FROM sessions WHERE user_id = ? OR token_hash <> ?'"),
  M('guarda mal el hash', 'src/auth.js', '.bind(b64(hash), b64(salt), ITERATIONS, user.id)', '.bind(b64(salt), b64(salt), ITERATIONS, user.id)'),
  M('no guarda la clave nueva', 'src/auth.js', "'UPDATE users SET pass_hash = ?, pass_salt = ?, iterations = ? WHERE id = ?'", "'UPDATE users SET pass_hash = ?, pass_salt = ?, iterations = ? WHERE id = ? AND 0'"),
  M('sin ruta /api/password', 'src/index.js', "parts[0] === 'password'", "parts[0] === 'clave'"),
  M('la ruta no devuelve el error', 'src/index.js', "    const r = await changePassword(req, env, user, current, next);\n    if (r.error) return fail(r.status, r.error);", "    const r = await changePassword(req, env, user, current, next);"),
  M('sin caracteres obligatorios', 'public/js/password.js', 'const chars = SETS.map((s) => s[randomBelow(s.length)]);', 'const chars = [];'),
  M('sin mezcla', 'public/js/password.js', '    [chars[i], chars[j]] = [chars[j], chars[i]];', '    void j;'),
  M('alfabeto con 0 y 1', 'public/js/password.js', "'23456789',", "'0123456789',"),
  M('largo de menos', 'public/js/password.js', 'while (chars.length < length)', 'while (chars.length < length - 1)'),
  M('acepta largos chicos', 'public/js/password.js', 'length < Math.max(MIN_PASSWORD, SETS.length)', 'length < SETS.length'),
  M('acepta largos no enteros', 'public/js/password.js', '!Number.isInteger(length) || ', ''),
  M('mínimo de 9', 'public/js/password.js', 'export const MIN_PASSWORD = 10;', 'export const MIN_PASSWORD = 9;'),
  // Catálogo
  M('base: dos ítems de LoRa cambiados de lugar', 'public/js/catalogo-base.js',
    "  it(LORA, 'Equipos', 'Central LoRa USB', 'Controlador microprocesado de 32 bits y doble núcleo, radio LoRa 920 MHz y conexión USB a la PC', 'u'),\n  it(LORA, 'Equipos', 'Antena 920 MHz con cable coaxial y descargador', 'Una por nodo y una para la central', 'u'),",
    "  it(LORA, 'Equipos', 'Antena 920 MHz con cable coaxial y descargador', 'Una por nodo y una para la central', 'u'),\n  it(LORA, 'Equipos', 'Central LoRa USB', 'Controlador microprocesado de 32 bits y doble núcleo, radio LoRa 920 MHz y conexión USB a la PC', 'u'),"),
  M('base: con precio', 'public/js/catalogo-base.js', "({ producto, seccion, d, x, u, p: '' })", "({ producto, seccion, d, x, u, p: '1' })"),
  M('base: falta un ítem de Trapezoide', 'public/js/catalogo-base.js', "  it(TRAP, 'Servicios', 'Ensayo en banco antes de la entrega', '', 'h'),\n", ''),
  M('carga base sin mirar si está vacío', 'src/index.js', '    if (has) return fail(409,', '    if (false) return fail(409,'),
  M('carga base sin orden', 'src/index.js', 'c.u, c.p, i + 1, now, now)));', 'c.u, c.p, 1, now, now)));'),
  M('lista sin ordenar', 'src/index.js', 'WHERE user_id = ? ORDER BY orden, created_at', 'WHERE user_id = ? ORDER BY d'),
  M('lista de todos los usuarios', 'src/index.js', 'FROM catalog WHERE user_id = ? ORDER BY orden', 'FROM catalog WHERE ? <> 0 ORDER BY orden'),
  M('editar ítems ajenos', 'src/index.js', 'updated_at = ? WHERE id = ? AND user_id = ?', 'updated_at = ? WHERE id = ? AND ? <> 0'),
  M('borrar ítems ajenos', 'src/index.js', "'DELETE FROM catalog WHERE id = ? AND user_id = ?'", "'DELETE FROM catalog WHERE id = ? AND ? <> 0'"),
  M('agregar no va al final', 'src/index.js', 'const orden = ((last && last.n) || 0) + 1;', 'const orden = 0;'),
  M('sin validar el ítem', 'src/index.js', '  if (c.error) throw new HttpError(400, c.error);\n  return c;', '  return c;'),
  M('acepta descripción vacía', 'public/js/catalogo.js', "  if (!out.d) return { error: 'Falta la descripción del ítem.' };\n", ''),
  M('acepta precios negativos o en letras', 'public/js/catalogo.js', "if (ps !== '' && !(/^\\d+(\\.\\d+)?$/.test(ps) && Number.isFinite(Number(ps))))", "if (ps !== '' && !Number.isFinite(Number(ps)))"),
  M('no pasa la coma a punto', 'public/js/catalogo.js', "String(p).trim().replace(',', '.')", 'String(p).trim()'),
  M('no recorta los textos', 'public/js/catalogo.js', '    out[k] = v.trim();', '    out[k] = v;'),
  M('sin largo máximo', 'public/js/catalogo.js', '    if (out[k].length > MAX[k]) return', '    if (false) return'),
  M('acepta tipos que no son texto', 'public/js/catalogo.js', "    if (typeof v !== 'string') return { error: 'El ítem tiene un formato inválido.' };\n", "    if (typeof v !== 'string') { out[k] = String(v); continue; }\n"),
  M('al presupuesto sin el detalle', 'public/js/catalogo.js', 'd: c.x ? `${c.d}\\n${c.x}` : c.d', 'd: c.d'),
  M('al presupuesto sin la cantidad', 'public/js/catalogo.js', 'q: String(q)', "q: '1'"),
  // db:bajar
  M('bajar: no borra lo viejo', 'scripts/db-bajar-sql.mjs', '  for (const t of Object.keys(TABLES)) out.push(`DELETE FROM ${t} WHERE user_id = ${uid};`);\n', ''),
  M('bajar: borra de todos los usuarios', 'scripts/db-bajar-sql.mjs', 'out.push(`DELETE FROM ${t} WHERE user_id = ${uid};`)', 'out.push(`DELETE FROM ${t};`)'),
  M('bajar: sin escapar comillas', 'scripts/db-bajar-sql.mjs', "return `'${v.replace(/'/g, \"''\")}'`;", "return `'${v}'`;"),
  M('bajar: nulos como texto', 'scripts/db-bajar-sql.mjs', "if (v === null || v === undefined) return 'NULL';", "if (v === null || v === undefined) return \"''\";"),
  M('bajar: acepta números inválidos', 'scripts/db-bajar-sql.mjs', '    if (!Number.isFinite(v)) throw new Error(`Número inválido: ${v}`);\n', ''),
  M('bajar: acepta tipos raros', 'scripts/db-bajar-sql.mjs', '  throw new Error(`Valor de tipo ${typeof v} no soportado.`);', "  return 'NULL';"),
  M('bajar: falta una columna', 'src/sync-core.js', "'share_token', 'shared_data', 'shared_at',", "'share_token', 'shared_data',"),
  M('bajar: huella sin ordenar', 'src/sync-core.js', '[...(rows[t] || [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))', '[...(rows[t] || [])]'),
  M('bajar: huella ciega a valores', 'src/sync-core.js', '.map((r) => cols.map((c) => r[c] ?? null))', '.map((r) => r.id)'),
  M('bajar: sin tope de tamaño', 'scripts/db-bajar-sql.mjs', '      if (new TextEncoder().encode(st).length > MAX_STATEMENT) {', '      if (false) {'),
  // db:subir y db:restaurar
  M('subir: sin exigir bajada previa', 'scripts/sync.mjs', '  if (!snap) throw new SyncError(', '  if (false) throw new SyncError('),
  M('subir: no mira si la nube cambió', 'scripts/sync.mjs', '  if (fingerprint(remote) !== fingerprint(snap)) {\n    throw new SyncError(`La nube cambió desde', '  if (false) {\n    throw new SyncError(`La nube cambió desde'),
  M('subir: sin --confirmar igual escribe', 'scripts/sync.mjs', "  if (!confirmar) return { status: 'resumen', diff: d };\n  const sql = buildLocalSql(local, remoteId);\n  const backup = store.saveBackup(mail, remote);", "  const sql = buildLocalSql(local, remoteId);\n  const backup = store.saveBackup(mail, remote);"),
  M('subir: sin respaldo', 'scripts/sync.mjs', '  const backup = store.saveBackup(mail, remote);\n  // Otra mirada', "  const backup = '';\n  // Otra mirada"),
  M('subir: respalda lo local en vez de la nube', 'scripts/sync.mjs', '  const backup = store.saveBackup(mail, remote);\n  // Otra mirada', '  const backup = store.saveBackup(mail, local);\n  // Otra mirada'),
  M('subir: sin la segunda mirada', 'scripts/sync.mjs', "  if (fingerprint(await readAll(io, 'remote', mail)) !== fingerprint(snap)) {", '  if (false) {'),
  M('subir: sin verificar al final', 'scripts/sync.mjs', '  if (fingerprint(after) !== fingerprint(local)) {', '  if (false) {'),
  M('subir: no actualiza la foto', 'scripts/sync.mjs', '  store.saveSnapshot(mail, after);\n  return { status: \'subido\'', "  return { status: 'subido'"),
  M('subir: escribe con el id local', 'scripts/sync.mjs', '  const sql = buildLocalSql(local, remoteId);', "  const sql = buildLocalSql(local, await userId(io, 'local', mail));"),
  M('subir: nada nunca', 'scripts/sync.mjs', "  if (isEmpty(d)) return { status: 'nada', diff: d };\n  if (!confirmar) return { status: 'resumen', diff: d };\n  const sql", "  if (!confirmar) return { status: 'resumen', diff: d };\n  const sql"),
  M('bajar: no guarda la foto', 'scripts/sync.mjs', '  store.saveSnapshot(mail, remote);\n', ''),
  M('diff: cambios invisibles', 'src/sync-core.js', "const same = (x, y) => cols.every((c) => (x[c] ?? null) === (y[c] ?? null));", 'const same = () => true;'),
  M('diff: sin enlaces rotos por borrado', 'src/sync-core.js', '    ...out.budgets.deleted.filter((r) => r.share_token),\n', ''),
  M('diff: sin enlaces quitados', 'src/sync-core.js', '    ...out.budgets.changed.filter((c) => c.from.share_token && c.from.share_token !== c.to.share_token).map((c) => c.from),\n', ''),
  M('describe: sin aviso de enlaces', 'src/sync-core.js', '  if (d.brokenLinks.length) {', '  if (false) {'),
  M('correo sin control', 'scripts/sync.mjs', "  if (!validMail(mail)) throw new SyncError(`Correo no válido: ${mail}`);\n", ''),
  M('correo laxo', 'scripts/sync.mjs', '/^[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+$/', '/^[^@\\s]+@[^@\\s]+$/'),
  M('restaurar: sin --confirmar igual escribe', 'scripts/sync.mjs', "  if (!confirmar) return { status: 'resumen', diff: d, mail: b.mail };\n", ''),
  M('restaurar: sin control del correo del respaldo', 'scripts/sync.mjs', '  if (!validMail(b.mail)) throw new SyncError(', '  if (false) throw new SyncError('),
  M('restaurar: no respalda lo de antes', 'scripts/sync.mjs', '  const backup = store.saveBackup(b.mail, remote);\n  await io.exec', "  const backup = '';\n  await io.exec"),
  // Sincronización desde la app: /api/sync en la nube
  M('sync: reemplaza sin mirar la base', 'src/sync.js', "      if (typeof body.base !== 'string' || await huella(current) !== body.base) {", '      if (false) {'),
  M('sync: sin controlar las filas', 'src/sync.js', '  if (problem) throw new HttpError(400, problem);\n', ''),
  M('sync: respalda lo nuevo', 'src/sync.js', '.bind(uid, String(motivo).slice(0, 200), before,', '.bind(uid, String(motivo).slice(0, 200), JSON.stringify(rows),'),
  M('sync: borra de todas las cuentas', 'src/sync.js', 'st.push(db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(uid));', "st.push(db.prepare(`DELETE FROM ${t} WHERE ? <> ''`).bind(uid));"),
  M('sync: guarda 11 respaldos', 'src/sync.js', 'export const KEEP_BACKUPS = 10;', 'export const KEEP_BACKUPS = 11;'),
  M('sync: sin verificar lo escrito', 'src/sync.js', '  if (await huella(await readRows(env, uid)) !== h) throw', '  if (false) throw'),
  M('sync: clave repetida como error 500', 'src/sync.js', "    if (/UNIQUE|PRIMARY KEY|constraint/i.test(String(e && e.message))) {", '    if (false) {'),
  M('sync: respaldo de otra cuenta', 'src/sync.js', "'SELECT id, motivo, rows, created_at FROM sync_backups WHERE id = ? AND user_id = ?'", "'SELECT id, motivo, rows, created_at FROM sync_backups WHERE id = ? AND ? <> \\'\\''"),
  M('sync: lista de todas las cuentas', 'src/sync.js', 'created_at FROM sync_backups WHERE user_id = ? ORDER BY id DESC', "created_at FROM sync_backups WHERE ? <> '' ORDER BY id DESC"),
  M('sync: datos de todas las cuentas', 'src/sync.js', ' FROM ${t} WHERE user_id = ? ORDER BY id`', " FROM ${t} WHERE ? <> '' ORDER BY id`"),
  M('sync: sin tope de tamaño', 'src/sync.js', '  if (size(JSON.stringify(rows)) > MAX_SYNC || size(before) > MAX_SYNC)', '  if (false)'),
  M('core: huella ciega', 'src/sync-core.js', 'new TextEncoder().encode(fingerprint(rows))', 'new TextEncoder().encode(String(rows.catalog.length))'),
  M('core: acepta repetidos', 'src/sync-core.js', '      if (ids.has(r.id)) return', '      if (false) return'),
  M('core: no mira el JSON', 'src/sync-core.js', 'if (!isJson(r.data) || (r.shared_data', 'if ((r.shared_data'),
  M('core: enlace libre', 'src/sync-core.js', "!/^[0-9a-f]{64}$/.test(r.share_token)", 'false'),
  M('core: enteros con coma', 'src/sync-core.js', "if (t[0] === 'i') return Number.isSafeInteger(v);", "if (t[0] === 'i') return typeof v === 'number';"),
  M('core: acepta NULL en todo', 'src/sync-core.js', "  if (v === null || v === undefined) return t.endsWith('?');", '  if (v === null || v === undefined) return true;'),
  // /api/nube en la copia local
  M('nube: activa también en la nube', 'src/sync.js', '  try { return new URL(env.NUBE_URL).origin !== url.origin; } catch { return false; }', '  return true;'),
  M('nube: el 401 de la nube llega al navegador', 'src/sync.js', '    const e = new HttpError(409, SESION_TERMINADA);', '    const e = new HttpError(401, SESION_TERMINADA);'),
  M('nube: no olvida la sesión vencida', 'src/sync.js', '    await setCookie(env, uid, null);\n    const e = new', '    const e = new'),
  M('nube: la clave mala devuelve 401', 'src/sync.js', 'r.status >= 500 ? 502 : 400', 'r.status >= 500 ? 502 : r.status'),
  M('nube: no guarda la sesión', 'src/sync.js', '    await setCookie(env, uid, sid);\n', ''),
  M('nube: entra con otro correo', 'src/sync.js', "{ email: user.email, password }", "{ email: 'otro@ejemplo.com', password }"),
  M('nube: desconectar no cierra allá', 'src/sync.js', "    if (cookie) await nube(env, cookie, 'logout', 'POST').catch(() => {});\n", ''),
  M('nube: bajar sin mirar lo mostrado', 'src/sync.js', "    await checkShown(body, local, cloud);\n    if (await huella(local) === await huella(cloud))", '    if (await huella(local) === await huella(cloud))'),
  M('nube: bajar respalda la nube', 'src/sync.js', "replaceRows(env, uid, local, cloud, 'Antes de bajar de la nube')", "replaceRows(env, uid, cloud, cloud, 'Antes de bajar de la nube')"),
  M('nube: bajar no guarda la base', 'src/sync.js', "    await setBase(env, uid, cloud);\n    return json({ status: 'bajado'", "    return json({ status: 'bajado'"),
  M('nube: subir sin base', 'src/sync.js', '    if (!est.base) throw', '    if (false) throw'),
  M('nube: subir sin mirar si la nube cambió', 'src/sync.js', '    if (hN !== await huella(JSON.parse(est.base))) {', '    if (false) {'),
  M('nube: subir sin mirar lo mostrado', 'src/sync.js', '    await checkShown(body, local, cloud);\n    if (hL === hN)', '    if (hL === hN)'),
  M('nube: sin verificar la subida', 'src/sync.js', '    if (await huella(after) !== hL) {', '    if (false) {'),
  M('nube: subir no guarda la base', 'src/sync.js', "    await setBase(env, uid, after);\n", ''),
  M('nube: sin punto de partida automático', 'src/sync.js', '    if (hL === hN && (!base || await huella(base) !== hN)) {', '    if (false) {'),
  M('nube: al bajar avisa enlaces', 'src/sync.js', 'describe({ ...diff(local, cloud), brokenLinks: [] })', 'describe(diff(local, cloud))'),
  M('nube: respaldo local con avisos de enlaces', 'src/sync.js', '    if (!enNube) d.brokenLinks = [];\n', ''),
  M('nube: restaurar la nube sin mirar', 'src/sync.js', "{ base: body.huella, rows: b.rows, motivo }", "{ base: (await nubeOk(env, uid, cookie, 'sync/datos')).huella, rows: b.rows, motivo }"),
  M('nube: restaurar esta PC sin mirar', 'src/sync.js', "      if (await huella(current) !== body.huella) throw new HttpError(409, cambio('La copia local'));\n", ''),
  M('agrupado ordena', 'public/js/catalogo.js', '  const out = [];\n  for (const c of list) {', '  const out = [];\n  for (const c of [...list].sort((a, b) => a.producto.localeCompare(b.producto))) {'),
];

const SELF_TEST = process.argv.includes('--autoprueba');
if (SELF_TEST) {
  const sabotage = MUTATIONS.find((m) => m.name === 'mínimo de 9');
  MUTATIONS.length = 0;
  MUTATIONS.push(M('inofensiva (tiene que sobrevivir)', 'public/js/password.js', '// Mezcla de Fisher-Yates', '// Mezcla Fisher-Yates'));
  MUTATIONS.witnessSabotage = sabotage;
}

function makeCopy(tag) {
  const dir = join(COPIES, `${process.pid}_${tag}`);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  for (const p of PARTS) cpSync(join(ROOT, p), join(dir, p), { recursive: true });
  return dir;
}
// Con CRLF en el árbol de trabajo los fragmentos se comparan en LF y se devuelven en CRLF.
function apply(dir, m) {
  const f = join(dir, m.file);
  const raw = readFileSync(f, 'utf8');
  const crlf = raw.includes('\r\n');
  const text = crlf ? raw.replace(/\r\n/g, '\n') : raw;
  const n = text.split(m.from).length - 1;
  if (n !== 1) throw new Error(`FRAGMENTO ${n ? 'REPETIDO' : 'NO ENCONTRADO'} (${n}): ${m.name}`);
  const out = text.replace(m.from, () => m.to);
  writeFileSync(f, crlf ? out.replace(/\n/g, '\r\n') : out);
}
/** Corre las pruebas de la copia. stopOnFail: corta en el primer "not ok". */
function runTests(dir, stopOnFail) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap'], { cwd: dir, env });
    // Se resuelve recién en "close": en Windows la copia queda tomada mientras el proceso vive.
    let out = '', firstFail = null, timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, TIMEOUT_MS);
    child.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/^\s*not ok \d+ - (.*)$/m);
      if (m && !firstFail) {
        firstFail = m[1];
        if (stopOnFail) child.kill();
      }
    });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) resolve({ result: 'timeout', out });
      else resolve({ result: code === 0 && !firstFail ? 'pass' : 'fail', firstFail, out });
    });
  });
}

const t0 = Date.now();
const elapsed = () => `${Math.round((Date.now() - t0) / 1000)} s`;
mkdirSync(COPIES, { recursive: true });

// Antes de empezar: todos los fragmentos existen una sola vez en los archivos reales.
const check = makeCopy('chequeo');
let badFragments = 0;
for (const m of MUTATIONS) {
  try { apply(check, m); } catch (e) { console.log(e.message); badFragments++; }
  cpSync(join(ROOT, m.file), join(check, m.file));
}
rmSync(check, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
if (badFragments) { console.log(`Corrida cancelada: ${badFragments} fragmento(s) con problemas.`); process.exit(2); }

// Testigo: la copia sin mutar corre en bucle mientras duran las mutaciones.
let running = true, witnessRuns = 0, witnessFails = 0;
const witness = (async () => {
  const dir = makeCopy('testigo');
  if (MUTATIONS.witnessSabotage) apply(dir, MUTATIONS.witnessSabotage);
  do {
    const r = await runTests(dir, false);
    witnessRuns++;
    if (r.result !== 'pass') {
      witnessFails++;
      writeFileSync(join(ROOT, 'diagnostico', `mutar_testigo_${witnessRuns}.txt`), r.out);
      console.log(`TESTIGO FALLÓ (corrida ${witnessRuns}): ${r.firstFail || r.result}`);
    }
  } while (running);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
})();

let next = 0, finished = 0;
const survivors = [];
async function worker(k) {
  while (next < MUTATIONS.length) {
    const m = MUTATIONS[next++];
    const dir = makeCopy(`m${k}`);
    apply(dir, m);
    const r = await runTests(dir, true);
    finished++;
    const tail = `[${finished}/${MUTATIONS.length} · ${elapsed()}]`;
    if (r.result === 'pass') { survivors.push(m.name); console.log(`SOBREVIVIÓ  ${m.name} ${tail}`); }
    else console.log(`detectada   ${m.name} — ${r.firstFail || r.result} ${tail}`);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
await Promise.all(Array.from({ length: PARALLEL }, (_, k) => worker(k)));
running = false;
await witness;
rmSync(COPIES, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

console.log(`\nMutaciones: ${MUTATIONS.length - survivors.length}/${MUTATIONS.length} detectadas en ${elapsed()}.`);
console.log(`Testigo: ${witnessRuns} corrida(s), ${witnessFails} falla(s).`);
if (witnessFails) { console.log('CORRIDA INVÁLIDA: el testigo falló.'); process.exit(3); }
process.exit(survivors.length ? 1 : 0);
