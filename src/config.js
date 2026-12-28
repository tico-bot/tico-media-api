'use strict';
const { SITE_ORIGIN, LEGACY_SITE_ORIGIN } = require('./site-api/config/tico-site');

const DEFAULT_ORIGINS = [
  SITE_ORIGIN,
  LEGACY_SITE_ORIGIN,
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

function loadConfig(env = process.env) {
  const required = ['MONGO_URI', 'MONGODB_SOCIAL_URI', 'JWT_SECRET'];
  const missing = required.filter(key => !String(env[key] || '').trim());
  if (missing.length) {
    throw new Error('Variáveis obrigatórias ausentes: ' + missing.join(', '));
  }
  if (String(env.JWT_SECRET).length < 32) {
    throw new Error('JWT_SECRET deve conter pelo menos 32 caracteres.');
  }

  const configuredOrigins = String(env.CORS_ORIGINS || '')
    .split(',')
    .map(value => value.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return Object.freeze({
    port: Number(env.PORT) || 3101,
    mongoUri: String(env.MONGO_URI).trim(),
    socialMongoUri: String(env.MONGODB_SOCIAL_URI).trim(),
    jwtSecret: String(env.JWT_SECRET),
    nodeEnv: env.NODE_ENV || 'development',
    corsOrigins: [...new Set([...DEFAULT_ORIGINS, ...configuredOrigins])],
  });
}

module.exports = { loadConfig, DEFAULT_ORIGINS };
