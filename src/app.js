'use strict';

const express = require('express');
const { createCorsMiddleware } = require('./middleware/cors');
const { createAvatarRouter } = require('./routes/avatar');
const { createProfileViewsRouter } = require('./routes/profile-views');

function createApp({ usersCollection, avatarStore, profileViewsCollections, config, siteApp = null }) {
  if (!config?.jwtSecret || !Array.isArray(config.corsOrigins)) {
    throw new TypeError('Configuração da API inválida.');
  }

  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(createCorsMiddleware(config.corsOrigins));
  // O Site API aceita payloads JSON de até 1 MB; o limite unificado
  // mantém compatibilidade sem alterar os limites específicos dos uploads.
  app.use(express.json({ limit: '1mb' }));

  // Only report readiness of the shared read connection, never individual records.
  let snapshot;
  app.get('/api/public/status', require('express-rate-limit').rateLimit({
    windowMs: 60000, limit: 300, standardHeaders: false, legacyHeaders: false,
    message: { queries: 'unknown' },
  }), (req, res) => {
    if (!snapshot || Date.now() - snapshot.checkedAt >= 15000) {
      const state = siteApp && require('mongoose').connection.readyState;
      const queries = state === 1 ? 'operational' : state === 0 ? 'unavailable' : 'unknown';
      snapshot = { queries, checkedAt: Date.now() };
    }
    res.set('Cache-Control', 'public, max-age=10').json(snapshot);
  });

  app.get('/health', (req, res) => {
    return res.status(200).json({ status: 'ok', service: 'tico-media-api' });
  });
  app.get('/', (req, res) => {
    return res.status(200).json({ status: 'ok', service: 'tico-media-api' });
  });

  app.use('/api', createAvatarRouter({
    usersCollection,
    avatarStore,
    jwtSecret: config.jwtSecret,
  }));

  if (profileViewsCollections) {
    app.use('/api', createProfileViewsRouter({
      usersCollection,
      ...profileViewsCollections,
      jwtSecret: config.jwtSecret,
    }));
  }

  // As rotas sociais, administrativas, de autenticação e do TicoBox do antigo
  // Site API são montadas no mesmo servidor e na mesma origem do Media API.
  // As rotas nativas de mídia acima têm precedência para manter compatibilidade.
  if (siteApp) app.use(siteApp);

  app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

  app.use((error, req, res, next) => {
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Corpo da requisição excede o limite permitido.' });
    }
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON inválido.' });
    }
    console.error('[Tico Media API] Erro não tratado:', error?.name || 'Erro');
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  });

  return app;
}

module.exports = { createApp };
