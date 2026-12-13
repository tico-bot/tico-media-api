'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');

const PROFILE_CODE = '[A-F0-9]{8}';

function validarDestinoPpp(method, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/') ||
      rawPath.startsWith('//') || rawPath.includes('\\') || rawPath.includes('#') ||
      rawPath.length > 2048) {
    return null;
  }

  let url;
  try {
    url = new URL(rawPath, 'http://127.0.0.1');
  } catch {
    return null;
  }
  if (url.origin !== 'http://127.0.0.1') return null;

  const pathname = url.pathname;
  const code = new RegExp('^' + PROFILE_CODE + '$');
  const routes = [
    { methods: ['GET'], path: /^\/$/ },
    { methods: ['GET'], path: /^\/groups$/ },
    { methods: ['GET', 'POST'], path: /^\/profiles$/ },
    { methods: ['GET'], path: new RegExp('^/profiles/' + PROFILE_CODE + '/photo$') },
    { methods: ['POST'], path: new RegExp('^/profiles/' + PROFILE_CODE + '/photo$') },
    { methods: ['PATCH', 'DELETE'], path: new RegExp('^/profiles/' + PROFILE_CODE + '$') },
    { methods: ['GET'], path: /^\/discovery$/ },
    { methods: ['GET'], path: /^\/matches$/ },
    { methods: ['POST'], path: /^\/actions$/ },
    { methods: ['POST'], path: /^\/blocks$/ },
    { methods: ['POST'], path: /^\/reports$/ },
    { methods: ['GET'], path: new RegExp('^/contact/' + PROFILE_CODE + '$') },
  ];
  if (!routes.some(route => route.methods.includes(method) && route.path.test(pathname))) {
    return null;
  }

  if (pathname === '/discovery') {
    const keys = [...url.searchParams.keys()];
    if (keys.some(key => !['profileCode', 'limit'].includes(key)) ||
        url.searchParams.getAll('profileCode').length !== 1 ||
        url.searchParams.getAll('limit').length > 1 ||
        !code.test(url.searchParams.get('profileCode') || '')) {
      return null;
    }
    const limit = url.searchParams.get('limit');
    if (limit !== null && !/^\d{1,2}$/.test(limit)) return null;
  } else if (url.search) {
    return null;
  }

  return url;
}

function obterPortaBot(env = process.env) {
  const raw = env.BOT_API_PORT || '3000';
  const port = Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function createPppProxyRouter({ auth, accountAuth, fetchImpl = globalThis.fetch, env = process.env } = {}) {
  if (typeof auth !== 'function' || typeof accountAuth !== 'function') {
    throw new TypeError('Os middlewares de autenticação são obrigatórios para o proxy PPP.');
  }

  const router = express.Router();
  router.use(rateLimit({
    windowMs: 60 * 1000,
    limit: 90,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas solicitações PPP. Aguarde um minuto e tente novamente.' },
  }));
  router.use(auth, accountAuth);

  router.use(async (req, res) => {
    const target = validarDestinoPpp(req.method, req.url);
    if (!target) {
      return res.status(404).json({ error: 'Rota PPP não encontrada.', code: 'PPP_ROUTE_NOT_FOUND' });
    }

    // A API de produção já expõe o PPP diretamente. Este proxy é o adaptador
    // local, mantendo a porta 3000 fora do navegador e reutilizando a API do bot.
    if (env.NODE_ENV === 'production') {
      return res.status(503).json({
        error: 'O proxy PPP local não está disponível neste ambiente.',
        code: 'PPP_LOCAL_PROXY_DISABLED',
      });
    }

    const port = obterPortaBot(env);
    if (!port) {
      return res.status(503).json({
        error: 'A porta da API local do Tico está configurada incorretamente.',
        code: 'BOT_API_PORT_INVALID',
      });
    }

    const upstreamUrl = new URL(
      '/api/ppp' + target.pathname + target.search,
      'http://127.0.0.1:' + port
    );
    const headers = {
      Authorization: req.headers.authorization,
      Accept: 'application/json, image/webp',
    };
    const init = {
      method: req.method,
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    };

    if (!['GET', 'HEAD'].includes(req.method)) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(req.body || {});
    }

    let upstream;
    try {
      upstream = await fetchImpl(upstreamUrl, init);
    } catch {
      return res.status(503).json({
        error: 'Não foi possível alcançar a API do Tico na porta ' + port + '. Verifique se o Tico Bot está em execução.',
        code: 'BOT_API_UNAVAILABLE',
      });
    }

    const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/')) {
      const image = Buffer.from(await upstream.arrayBuffer());
      res.set({
        'Content-Type': contentType,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.status(upstream.status).send(image);
    }

    const data = await upstream.json().catch(() => ({
      error: 'A API do Tico retornou uma resposta inválida.',
      code: 'BOT_API_INVALID_RESPONSE',
    }));
    return res.status(upstream.status).json(data);
  });

  return router;
}

module.exports = { createPppProxyRouter, validarDestinoPpp, obterPortaBot };
