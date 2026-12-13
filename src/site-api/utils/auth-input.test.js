'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const AuthInput = require('./auth-input');

function parsePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return /^[1-9]\d{6,14}$/.test(digits) ? digits : null;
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
  for (const phone of ['01234567', '123456', '1234567890123456']) {
    assert.equal(AuthInput.validateSignupPayload({ ...valid, idWhatsApp: phone }, parsePhone, 'OTP inválido.').ok, false);
  }
  assert.match(AuthInput.validateSignupPayload({ ...valid, password: 'short' }, parsePhone, 'OTP inválido.').error, /10 caracteres/u);
  assert.match(AuthInput.validateSignupPayload({ ...valid, password: '😀'.repeat(19) }, parsePhone, 'OTP inválido.').error, /72 bytes/u);
});

test('login supports username, email and formatted phone identifiers', () => {
  for (const [input, expectedPhone, digits] of [
    [{ identifier: '  MEMBER@EXAMPLE.COM ', password: 'password' }, false, ''],
    [{ username: 'Some_User', password: 'password' }, false, ''],
    [{ identifier: '+55 (11) 99999-9999', password: 'password' }, true, '5511999999999'],
    [{ identifier: '+351 912 345 678', password: 'password' }, true, '351912345678'],
  ]) {
    const result = AuthInput.validateLoginPayload(input);
    assert.equal(result.ok, true);
    assert.equal(result.value.looksLikePhone, expectedPhone);
    assert.equal(result.value.digits, digits);
  }
});

test('login does not classify invalid E.164 lengths or zero-prefixed numbers as phones', () => {
  for (const identifier of ['123456', '01234567', '1234567890123456', '351+912345678']) {
    const result = AuthInput.validateLoginPayload({ identifier, password: 'password' });
    assert.equal(result.ok, true);
    assert.equal(result.value.looksLikePhone, false);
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

test('signup and recovery accept international E.164 telephone numbers', () => {
  for (const phone of ['351912345678', '14155552671', '244923456789', '358401234567']) {
    const signup = AuthInput.validateSignupPayload({
      idWhatsApp: '+' + phone,
      username: 'international_user',
      email: 'international@example.com',
      password: 'secure-password-123',
      codigo: '123456',
    }, parsePhone, 'OTP inválido.');
    assert.equal(signup.ok, true, 'expected ' + phone + ' to be accepted on signup');
    assert.equal(signup.value.phoneDigits, phone);

    const recovery = AuthInput.validateRecoveryPayload({
      idWhatsApp: '+' + phone,
      codigo: '123456',
      novaSenha: 'new-secure-password-123',
    }, parsePhone, 'OTP inválido.');
    assert.equal(recovery.ok, true, 'expected ' + phone + ' to be accepted on recovery');
    assert.equal(recovery.value.phoneDigits, phone);
  }
});

test('password validation applies the bcrypt UTF-8 byte boundary', () => {
  assert.equal(AuthInput.validatePassword('ordinary-password-123').ok, true);
  assert.equal(AuthInput.validatePassword('a'.repeat(73)).ok, false);
  assert.equal(AuthInput.validatePassword('😀'.repeat(19)).ok, false);
});
