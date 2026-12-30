'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./app');
const { createApp: createSiteApp } = require('./site-api/app');

async function createCombinedServer() {
  const siteApp = createSiteApp({
    NODE_ENV: 'test',
    CORS_ORIGINS: 'https://tico-bot.github.io',
  });
  const app = createApp({
    usersCollection: { findOne: async () => null },
    avatarStore: { get: async () => null, save: async () => undefined, remove: async () => 0 },
    profileViewsCollections: null,
    config: {
      jwtSecret: 'test-secret-that-is-long-enough-for-tests-123',
      corsOrigins: ['https://tico-bot.github.io'],
    },
    siteApp,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return { server, address: () => server.address() };
}

test('o processo unificado mantém o health check do Tico Media API', async t => {
  const instance = await createCombinedServer();
  t.after(() => new Promise(resolve => instance.server.close(resolve)));

  const response = await fetch('http://127.0.0.1:' + instance.address().port + '/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', service: 'tico-media-api' });
});

test('as rotas TicoBox do antigo Site API são atendidas pelo mesmo servidor', async t => {
  const instance = await createCombinedServer();
  t.after(() => new Promise(resolve => instance.server.close(resolve)));

  const response = await fetch('http://127.0.0.1:' + instance.address().port + '/api/ticobox/stories/feed');
  assert.equal(response.status, 401, 'a rota deve existir e exigir autenticação, não responder 404');
  assert.match((await response.json()).error, /Token ausente/);
});

test('o CORS unificado permite POST e PATCH usados pelos recursos sociais', async t => {
  const instance = await createCombinedServer();
  t.after(() => new Promise(resolve => instance.server.close(resolve)));

  const response = await fetch('http://127.0.0.1:' + instance.address().port + '/api/ticobox/stories/feed', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://tico-bot.github.io',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
  assert.equal(response.status, 204);
  const methods = response.headers.get('access-control-allow-methods') || '';
  assert.match(methods, /POST/);
  assert.match(methods, /PATCH/);
});

test('status público divulga somente estado e horário, com cache curto', async t => {
  const instance = await createCombinedServer();
  t.after(() => instance.server.close());
  const url = 'http://127.0.0.1:' + instance.address().port + '/api/public/status';
  const result = await (await fetch(url)).json();
  assert.deepEqual(result, {queries:'unavailable', checkedAt:result.checkedAt});
  assert.ok(Number.isFinite(result.checkedAt));
  assert.deepEqual(await (await fetch(url)).json(),result);
});
