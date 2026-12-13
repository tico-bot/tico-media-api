'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const AuthInput = require('./auth-input');

function parsePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

test('signup validation normalizes account identifiers without changing password bytes', () => {
  const result = AuthInput.validateSignupPayload({
    idWhatsApp: ' +55 (11) 99999-9999 ',
    username: ' New_User ',
    email: ' MEMBER@EXAMPLE.COM ',
    password: 'A secure password 123',
    codigo: ' 123456 ',
  }, parsePhone, 'Código inválido.');

  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    phoneDigits: '5511999999999',
    username: 'new_user',
    password: 'A secure password 123',
    email: 'member@example.com',
    code: '123456',
  });
});

test('username is normalized and accepts only unique-handle characters and length', () => {
  assert.deepEqual(AuthInput.validateUsername('  New_User9  '), { ok: true, value: 'new_user9' });
  for (const invalid of ['', 'ab', 'x'.repeat(31), 'bad-name', 'two words', 'with.dot', null]) {
    assert.equal(AuthInput.validateUsername(invalid).ok, false, 'invalid value should be rejected');
  }
});
test('signup validation enforces exact field limits and formats', () => {
  const valid = {
    idWhatsApp: '5511999999999@s.whatsapp.net',
    username: 'new_user',
    email: 'member@example.com',
    password: 'secure-password-123',
    codigo: '123456',
  };
  assert.equal(AuthInput.validateSignupPayload({ ...valid, username: 'ab' }, parsePhone, 'OTP inválido.').error,
    'Usuário deve ter entre 3 e 30 caracteres.');
  assert.equal(AuthInput.validateSignupPayload({ ...valid, username: 'bad-name' }, parsePhone, 'OTP inválido.').error,
    'Usuário só pode conter letras, números e _.');
  assert.equal(AuthInput.validateSignupPayload({ ...valid, email: 'not-an-email' }, parsePhone, 'OTP inválido.').error,
    AuthInput.EMAIL_ERROR);
  assert.equal(AuthInput.validateSignupPayload({ ...valid, codigo: '123' }, parsePhone, 'OTP inválido.').error,
    'OTP inválido.');
  assert.match(AuthInput.validateSignupPayload({ ...valid, password: 'short' }, parsePhone, 'OTP inválido.').error, /10 caracteres/u);
  assert.match(AuthInput.validateSignupPayload({ ...valid, password: '😀'.repeat(19) }, parsePhone, 'OTP inválido.').error, /72 bytes/u);
});

test('login supports username, email and formatted phone identifiers', () => {
  for (const [input, expectedPhone, digits] of [
    [{ identifier: '  MEMBER@EXAMPLE.COM ', password: 'password' }, false, ''],
    [{ username: 'Some_User', password: 'password' }, false, ''],
    [{ identifier: '+55 (11) 99999-9999', password: 'password' }, true, '5511999999999'],
  ]) {
    const result = AuthInput.validateLoginPayload(input);
    assert.equal(result.ok, true);
    assert.equal(result.value.looksLikePhone, expectedPhone);
    assert.equal(result.value.digits, digits);
  }
});

test('login rejects blank and overlong fields before account lookup', () => {
  assert.equal(AuthInput.validateLoginPayload({ identifier: '  ', password: 'x' }).ok, false);
  assert.equal(AuthInput.validateLoginPayload({ identifier: 'x'.repeat(255), password: 'x' }).error, 'Credenciais inválidas.');
  assert.equal(AuthInput.validateLoginPayload({ identifier: 'user', password: 'x'.repeat(129) }).ok, false);
});

test('recovery requires a normalized WhatsApp number, six digit OTP and valid password', () => {
  const valid = AuthInput.validateRecoveryPayload({
    idWhatsApp: '+55 11 99999-9999',
    codigo: '123456',
    novaSenha: 'a-new-secure-password',
  }, parsePhone, 'OTP inválido.');
  assert.equal(valid.ok, true);
  assert.equal(valid.value.phoneDigits, '5511999999999');

  for (const payload of [
    { idWhatsApp: '1', codigo: '123456', novaSenha: 'a-new-secure-password' },
    { idWhatsApp: '5511999999999', codigo: '123', novaSenha: 'a-new-secure-password' },
    { idWhatsApp: '5511999999999', codigo: '123456', novaSenha: 'short' },
  ]) {
    const result = AuthInput.validateRecoveryPayload(payload, parsePhone, 'OTP inválido.');
    assert.equal(result.ok, false);
    assert.equal(result.error, 'OTP inválido.');
  }
});

test('password validation applies the bcrypt UTF-8 byte boundary', () => {
  assert.equal(AuthInput.validatePassword('ordinary-password-123').ok, true);
  assert.equal(AuthInput.validatePassword('a'.repeat(73)).ok, false);
  assert.equal(AuthInput.validatePassword('😀'.repeat(19)).ok, false);
});
