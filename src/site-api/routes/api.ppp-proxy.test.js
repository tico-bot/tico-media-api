'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createPppProxyRouter, validarDestinoPpp } = require('./api.ppp-proxy');
const apiRouter = require('./api');

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token ausente.' });
  }
  req.user = { idWhatsApp: '5511999999999@s.whatsapp.net', tokenType: 'account' };
  return next();
}

function accountAuth(req, res, next) {
  if (req.user?.tokenType === 'profile') {
    return res.status(403).json({ error: 'Entre com sua conta.' });
  }
  return next();
}

async function startServer(t, options = {}) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/ppp', createPppProxyRouter({
    auth,
    accountAuth,
    fetchImpl: options.fetchImpl || globalThis.fetch,
    env: options.env || { NODE_ENV: 'test', BOT_API_PORT: '3000' },
  }));
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('proxy PPP encaminha Matches à API do bot com o token da sessão', async t => {
  let captured;
  const fetchImpl = async (url, init) => {
    captured = { url: String(url), init };
    return new Response(JSON.stringify({ matches: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const base = await startServer(t, { fetchImpl });
  const response = await fetch(base + '/api/ppp/matches', {
    headers: { Authorization: 'Bearer session-token' },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { matches: [] });
  assert.equal(captured.url, 'http://127.0.0.1:3000/api/ppp/matches');
  assert.equal(captured.init.method, 'GET');
  assert.equal(captured.init.headers.Authorization, 'Bearer session-token');
});

test('proxy PPP mantém respostas de foto como imagem privada', async t => {
  const bytes = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03]);
  const base = await startServer(t, {
    fetchImpl: async () => new Response(bytes, {
      status: 200,
      headers: { 'Content-Type': 'image/webp' },
    }),
  });
  const response = await fetch(base + '/api/ppp/profiles/A1B2C3D4/photo', {
    headers: { Authorization: 'Bearer session-token' },
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.match(response.headers.get('cache-control'), /private/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
});

test('proxy PPP recusa caminhos fora da lista permitida', async t => {
  let called = false;
  const base = await startServer(t, {
    fetchImpl: async () => {
      called = true;
      return new Response('{}');
    },
  });
  const response = await fetch(base + '/api/ppp/unknown', {
    headers: { Authorization: 'Bearer session-token' },
  });

  assert.equal(response.status, 404);
  assert.equal(called, false);
});

test('proxy PPP exige autenticação antes de encaminhar', async t => {
  let called = false;
  const base = await startServer(t, {
    fetchImpl: async () => {
      called = true;
      return new Response('{}');
    },
  });
  const response = await fetch(base + '/api/ppp/matches');

  assert.equal(response.status, 401);
  assert.equal(called, false);
});

test('proxy PPP converte falha de conexão com o bot em 503 claro', async t => {
  const base = await startServer(t, {
    fetchImpl: async () => { throw new Error('connection refused'); },
  });
  const response = await fetch(base + '/api/ppp/matches', {
    headers: { Authorization: 'Bearer session-token' },
  });

  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'BOT_API_UNAVAILABLE');
});

test('a API principal reconhece /api/ppp e exige a sessão normal', async t => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/ppp/matches');
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /Token ausente/i);
});

test('validação de destinos PPP restringe consultas de descoberta', () => {
  assert.ok(validarDestinoPpp('GET', '/discovery?profileCode=A1B2C3D4&limit=24'));
  assert.equal(validarDestinoPpp('GET', '/discovery?profileCode=A1B2C3D4&admin=true'), null);
  assert.equal(validarDestinoPpp('GET', '/matches?arbitrary=true'), null);
  assert.equal(validarDestinoPpp('POST', '/matches'), null);
  assert.equal(validarDestinoPpp('GET', 'https://example.com/api'), null);
});
