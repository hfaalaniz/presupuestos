// Generador de contraseñas. Lo usan el navegador y el comando user:add (Node), así que
// sólo depende de crypto.getRandomValues, que existe en los dos.
export const MIN_PASSWORD = 10;

// Sin caracteres que se confunden al leerlos o dictarlos: 0/O, 1/l/I.
const SETS = [
  'ABCDEFGHJKLMNPQRSTUVWXYZ',
  'abcdefghijkmnopqrstuvwxyz',
  '23456789',
  '!#$%&*+-=?@_',
];
export const ALPHABET = SETS.join('');

// Entero uniforme en [0, n), descartando los valores que sesgarían el módulo.
function randomBelow(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

/** Contraseña con al menos una mayúscula, una minúscula, un número y un símbolo. */
export function generatePassword(length = 16) {
  if (!Number.isInteger(length) || length < Math.max(MIN_PASSWORD, SETS.length)) {
    throw new RangeError(`La longitud debe ser un entero de al menos ${MIN_PASSWORD}.`);
  }
  const chars = SETS.map((s) => s[randomBelow(s.length)]);
  while (chars.length < length) chars.push(ALPHABET[randomBelow(ALPHABET.length)]);
  // Mezcla de Fisher-Yates para que los obligatorios no queden siempre al principio.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
