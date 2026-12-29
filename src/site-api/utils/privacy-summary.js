'use strict';

// Resumo da própria conta autenticada, não uma exportação integral.
const FIELDS = 'idWhatsApp uid username email nome displayName telefone bio mostrarTelefonePublico profilePrivate profileViewHistoryEnabled criadoEm createdAt updatedAt';
function privacySummary(user) {
  return {
    generatedAt: new Date().toISOString(),
    scope: 'account-summary',
    identity: { idWhatsApp: user.idWhatsApp, uid: user.uid || null, username: user.username || null,
      email: user.email || null, displayName: user.displayName || user.nome || null, phone: user.telefone || null, bio: user.bio || null },
    preferences: { publicPhone: user.mostrarTelefonePublico !== false, privateProfile: user.profilePrivate === true,
      profileViewHistory: user.profileViewHistoryEnabled !== false },
    account: { createdAt: user.criadoEm || user.createdAt || null, updatedAt: user.updatedAt || null },
    fullAccessRequest: { channel: '/support', category: 'privacidade', privacyRequest: 'access' },
  };
}
module.exports = { FIELDS, privacySummary };
