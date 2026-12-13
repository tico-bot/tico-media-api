'use strict';

const PASSWORD_ERROR = 'A senha deve ter pelo menos 10 caracteres e no máximo 72 bytes em UTF-8.';
const EMAIL_ERROR = 'Digite um email válido.';
const USERNAME_LENGTH_ERROR = 'Usuário deve ter entre 3 e 30 caracteres.';
const USERNAME_FORMAT_ERROR = 'Usuário só pode conter letras, números e _.';
const PHONE_ERROR = 'Número de WhatsApp inválido.';

function validateUsername(value) {
  if (typeof value !== 'string') {
    return { ok: false, error: 'Informe um nome de usu\u00E1rio v\u00E1lido.' };
  }
  const username = value.trim().toLowerCase();
  if (username.length < 3 || username.length > 30) {
    return { ok: false, error: USERNAME_LENGTH_ERROR };
  }
  if (!/^[a-z0-9_]+$/.test(username)) {
    return { ok: false, error: USERNAME_FORMAT_ERROR };
  }
  return { ok: true, value: username };
}

function normalizeWhatsAppNumber(value, parseNumeroWhatsApp) {
  if (typeof value !== 'string' || typeof parseNumeroWhatsApp !== 'function') return null;
  return parseNumeroWhatsApp(value);
}

function validatePassword(value) {
  if (typeof value !== 'string'
      || value.length < 10
      || value.length > 128
      || Buffer.byteLength(value, 'utf8') > 72) {
    return { ok: false, error: PASSWORD_ERROR };
  }
  return { ok: true, value };
}

function validateSignupPayload(body, parseNumeroWhatsApp, otpError) {
  const { idWhatsApp, username, password, codigo, email, displayName } = body || {};
  if (typeof idWhatsApp !== 'string' || typeof username !== 'string'
      || typeof password !== 'string' || typeof codigo !== 'string'
      || typeof email !== 'string') {
    return {
      ok: false,
      error: 'WhatsApp, usuário, senha, email e código de verificação são obrigatórios.',
    };
  }

  const phoneDigits = normalizeWhatsAppNumber(idWhatsApp, parseNumeroWhatsApp);
  const usernameValidation = validateUsername(username);
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedCode = codigo.trim();
  const normalizedDisplayName = typeof displayName === 'string' ? displayName.trim() : '';

  if (!phoneDigits) return { ok: false, error: PHONE_ERROR };
  if (!usernameValidation.ok) return usernameValidation;
  const normalizedUsername = usernameValidation.value;

  const passwordValidation = validatePassword(password);
  if (!passwordValidation.ok) return passwordValidation;

  if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
    return { ok: false, error: EMAIL_ERROR };
  }
  if (!/^\d{6}$/.test(normalizedCode)) {
    return { ok: false, error: otpError || 'Código inválido.' };
  }
  if (displayName !== undefined
      && (typeof displayName !== 'string' || normalizedDisplayName.length < 2 || normalizedDisplayName.length > 40)) {
    return { ok: false, error: 'Nome de exibição deve ter entre 2 e 40 caracteres.' };
  }

  return {
    ok: true,
    value: {
      phoneDigits,
      username: normalizedUsername,
      password,
      email: normalizedEmail,
      ...(displayName !== undefined ? { displayName: normalizedDisplayName } : {}),
      code: normalizedCode,
    },
  };
}

function validateLoginPayload(body) {
  const { identifier, username, password } = body || {};
  const rawIdentifier = typeof identifier === 'string' ? identifier : username;
  if (typeof rawIdentifier !== 'string' || !rawIdentifier.trim()
      || typeof password !== 'string' || !password) {
    return {
      ok: false,
      error: 'Email, telefone ou nome de usuário e senha são obrigatórios.',
    };
  }
  if (rawIdentifier.length > 254 || password.length > 128) {
    return { ok: false, error: 'Credenciais inválidas.' };
  }

  const normalizedIdentifier = rawIdentifier.trim().toLowerCase();
  const digits = normalizedIdentifier.replace(/\D/g, '');
  const looksLikePhone = /^[+\d\s().-]+$/.test(rawIdentifier.trim())
    && digits.length >= 8 && digits.length <= 15;

  return {
    ok: true,
    value: {
      rawIdentifier,
      identifier: normalizedIdentifier,
      password,
      digits,
      looksLikePhone,
    },
  };
}

function validateRecoveryPayload(body, parseNumeroWhatsApp, otpError) {
  const { idWhatsApp, codigo, novaSenha } = body || {};
  const phoneDigits = normalizeWhatsAppNumber(
    typeof idWhatsApp === 'string' ? idWhatsApp : '',
    parseNumeroWhatsApp,
  );
  const passwordValidation = validatePassword(novaSenha);
  const normalizedCode = typeof codigo === 'string' ? codigo.trim() : '';

  if (!phoneDigits || !/^\d{6}$/.test(normalizedCode) || !passwordValidation.ok) {
    return { ok: false, error: otpError || 'Não foi possível validar o código informado.' };
  }

  return {
    ok: true,
    value: { phoneDigits, code: normalizedCode, password: novaSenha },
  };
}

module.exports = {
  PASSWORD_ERROR,
  EMAIL_ERROR,
  USERNAME_LENGTH_ERROR,
  USERNAME_FORMAT_ERROR,
  PHONE_ERROR,
  validateUsername,
  normalizeWhatsAppNumber,
  validatePassword,
  validateSignupPayload,
  validateLoginPayload,
  validateRecoveryPayload,
};
