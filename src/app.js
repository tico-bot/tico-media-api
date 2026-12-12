'use strict';

const express = require('express');
const { createCorsMiddleware } = require('./middleware/cors');
const { createAvatarRouter } = require('./routes/avatar');
const { createProfileViewsRouter } = require('./routes/profile-views');

function createApp({ usersCollection, avatarStore, profileViewsCollection, followsCollection, userBlocksCollection, identityMappingsCollection, config }) {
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
  app.use(express.json({ limit: '64kb' }));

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

  if (profileViewsCollection && followsCollection && userBlocksCollection && identityMappingsCollection) {
    app.use('/api', createProfileViewsRouter({
      usersCollection,
      profileViewsCollection,
      followsCollection,
      userBlocksCollection,
      identityMappingsCollection,
      jwtSecret: config.jwtSecret,
    }));
  }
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
