'use strict';

const DISPLAY_NAME_MAX_LENGTH = 40;
const BIO_MAX_LENGTH = 150;

function normalizeProfileDisplayName(value) {
  if (typeof value !== 'string') {
    return { ok: false, error: 'Informe um nome de exibição válido.' };
  }
  const displayName = value.normalize('NFC').trim();
  if (!displayName || displayName.length > DISPLAY_NAME_MAX_LENGTH || /[\r\n\u0000-\u001f\u007f]/u.test(displayName)) {
    return { ok: false, error: 'O nome deve ter de 1 a 40 caracteres em uma única linha.' };
  }
  return { ok: true, value: displayName };
}

function normalizeProfileBio(value) {
  if (typeof value !== 'string') {
    return { ok: false, error: 'Informe uma apresentação válida.' };
  }
  const bio = value.normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (bio.length > BIO_MAX_LENGTH) {
    return { ok: false, error: 'A apresentação deve ter no máximo 150 caracteres.' };
  }
  return { ok: true, value: bio || null };
}

function getProfileMetadata(user = {}) {
  const toIso = value => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  };
  return {
    criadoEm: toIso(user.createdAt),
    atualizadoEm: toIso(user.updatedAt),
  };
}

module.exports = {
  DISPLAY_NAME_MAX_LENGTH,
  BIO_MAX_LENGTH,
  normalizeProfileDisplayName,
  normalizeProfileBio,
  getProfileMetadata,
};
