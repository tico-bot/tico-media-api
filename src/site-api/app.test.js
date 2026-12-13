'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./app');

async function withServer(run) {
  const app = createApp({
    NODE_ENV: 'test',
    CORS_ORIGINS: 'https://tico-bot.github.io',
    TRUST_PROXY: '0',
  });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  try {
    await run('http://127.0.0.1:' + server.address().port);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('health responde sem depender de uma ligação ao MongoDB', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(baseUrl + '/health');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: 'ok',
      service: 'tico-site-api',
    });
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('x-powered-by'), null);
  });
});

test('rotas desconhecidas devolvem 404 estruturado', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(baseUrl + '/api/route-that-does-not-exist');
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Rota não encontrada.' });
  });
});

test('JSON inválido é rejeitado com 400 sem expor detalhes internos', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"username":',
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: 'JSON inválido no corpo da requisição.',
    });
  });
});
