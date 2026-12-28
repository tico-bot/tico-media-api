'use strict';

// Origem pública canônica; a origem antiga só é mantida para compatibilidade CORS.
const SITE_ORIGIN = 'https://tico-bot-site.vercel.app';
const LEGACY_SITE_ORIGIN = 'https://tico-bot.github.io';
const SITE_URLS = Object.freeze({
  comandos: SITE_ORIGIN + '/comandos.html',
  cadastro: SITE_ORIGIN + '/cadastro.html',
  ppp: SITE_ORIGIN + '/ppp.html',
  perfil: SITE_ORIGIN + '/perfil.html',
});
module.exports = { SITE_ORIGIN, LEGACY_SITE_ORIGIN, SITE_URLS };
