'use strict';

const express = require('express');
const apiRouter = require('./routes/api');
const { createCorsMiddleware } = require('./utils/cors');

function createApp(env = process.env) {
  const app = express();
  app.disable('x-powered-by');
  const trustProxy = env.TRUST_PROXY === undefined || env.TRUST_PROXY === ''
    ? false
    : (env.TRUST_PROXY === 'true' ? true : env.TRUST_PROXY === 'false' ? false
      : (Number.isFinite(Number(env.TRUST_PROXY)) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY));
  app.set('trust proxy', trustProxy);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(createCorsMiddleware(env));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (req, res) => {
    return res.status(200).json({ status: 'ok', service: 'tico-site-api' });
  });
  app.get('/', (req, res) => {
    return res.status(200).json({ service: 'tico-site-api', status: 'online' });
  });

  app.use('/api', apiRouter);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

  app.use((error, req, res, next) => {
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON inválido no corpo da requisição.' });
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Corpo da requisição excede o limite permitido.' });
    }
    console.error('[API] Erro não tratado:', error?.stack || error?.message || error);
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  });

  return app;
}

module.exports = { createApp };
