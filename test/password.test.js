import test from 'node:test';
import assert from 'node:assert/strict';
import { ALPHABET, MIN_PASSWORD, generatePassword } from '../public/js/password.js';

test('la contraseña generada tiene el largo pedido y sólo caracteres del alfabeto', () => {
  for (const n of [MIN_PASSWORD, 16, 40]) {
    const p = generatePassword(n);
    assert.equal(p.length, n);
    for (const c of p) assert.ok(ALPHABET.includes(c), `carácter fuera del alfabeto: ${c}`);
  }
  assert.equal(generatePassword().length, 16);
});
test('siempre trae mayúscula, minúscula, número y símbolo', () => {
  for (let i = 0; i < 500; i++) {
    const p = generatePassword(MIN_PASSWORD);
    assert.match(p, /[A-Z]/); assert.match(p, /[a-z]/); assert.match(p, /[0-9]/); assert.match(p, /[^A-Za-z0-9]/);
  }
});
test('no usa caracteres que se confunden', () => {
  assert.doesNotMatch(ALPHABET, /[0O1lI]/);
});
test('los obligatorios no quedan siempre en el mismo lugar', () => {
  const firsts = new Set();
  for (let i = 0; i < 200; i++) firsts.add(/[A-Z]/.test(generatePassword(MIN_PASSWORD)[0]) ? 'M' : 'otro');
  assert.equal(firsts.size, 2);
});
test('no se repiten', () => {
  const seen = new Set();
  for (let i = 0; i < 1000; i++) seen.add(generatePassword());
  assert.equal(seen.size, 1000);
});
test('rechaza largos menores al mínimo o no enteros', () => {
  assert.throws(() => generatePassword(MIN_PASSWORD - 1), RangeError);
  assert.throws(() => generatePassword(12.5), RangeError);
});
