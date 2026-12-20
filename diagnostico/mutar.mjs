// Mutaciones del cambio de contraseña y del generador. Nunca toca los archivos reales:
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
const PARTS = ['src', 'public/js', 'test', 'migrations', 'package.json'];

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
