'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bridge = require('./bot-bridge');

const originalFetch = global.fetch;
const originalEnv = {
  NODE_ENV: process.env.NODE_ENV,
  BOT_INTERNAL_API_URL: process.env.BOT_INTERNAL_API_URL,
  BOT_BRIDGE_SECRET: process.env.BOT_BRIDGE_SECRET,
};
const SECRET = 'bridge-client-test-secret-with-at-least-32-characters';

test.after(() => {
  global.fetch = originalFetch;
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('assina requisições com HMAC sobre timestamp, nonce, caminho e corpo', async () => {
  process.env.NODE_ENV = 'production';
  process.env.BOT_INTERNAL_API_URL = 'https://bot.example/internal/bot';
  process.env.BOT_BRIDGE_SECRET = SECRET;

  let request;
  global.fetch = async (url, options) => {
    request = { url: new URL(url), options };
    return new Response(JSON.stringify({ online: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  assert.equal(await bridge.assertAvailable(), true);
  assert.equal(request.url.href, 'https://bot.example/internal/bot/status');
  assert.equal(request.options.method, 'POST');

  const timestamp = request.options.headers['X-Tico-Timestamp'];
  const nonce = request.options.headers['X-Tico-Nonce'];
  const body = request.options.body;
  const hash = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
  const canonical = [timestamp, nonce, 'POST', request.url.pathname, hash].join('\n');
  const expected = crypto.createHmac('sha256', SECRET).update(canonical, 'utf8').digest('hex');

  assert.match(timestamp, /^\d{13}$/);
  assert.match(nonce, /^[A-Za-z0-9_-]{20,100}$/);
  assert.equal(request.options.headers['X-Tico-Signature'], expected);
  assert.equal(body, '{}');
  assert.equal(request.options.signal.aborted, false);
});

test('exige HTTPS para o serviço interno em produção', async () => {
  process.env.NODE_ENV = 'production';
  process.env.BOT_INTERNAL_API_URL = 'http://bot.example/internal/bot';
  process.env.BOT_BRIDGE_SECRET = SECRET;

  await assert.rejects(
    bridge.assertAvailable(),
    error => error.code === 'BOT_BRIDGE_NOT_CONFIGURED'
  );
});

test('falha de forma fechada quando a chave ou o endereço interno não estão configurados', async () => {
  process.env.NODE_ENV = 'production';
  delete process.env.BOT_INTERNAL_API_URL;
  delete process.env.BOT_BRIDGE_SECRET;

  await assert.rejects(
    bridge.assertAvailable(),
    error => error.code === 'BOT_BRIDGE_NOT_CONFIGURED'
  );
});

test('não considera o WhatsApp disponível quando o serviço informa offline', async () => {
  process.env.NODE_ENV = 'production';
  process.env.BOT_INTERNAL_API_URL = 'https://bot.example/internal/bot';
  process.env.BOT_BRIDGE_SECRET = SECRET;
  global.fetch = async () => new Response(JSON.stringify({ online: false }), { status: 200 });

  await assert.rejects(
    bridge.assertAvailable(),
    error => error.code === 'BOT_BRIDGE_OFFLINE'
  );
});

test('transforma falhas de transporte em indisponibilidade sem expor detalhes', async () => {
  process.env.NODE_ENV = 'production';
  process.env.BOT_INTERNAL_API_URL = 'https://bot.example/internal/bot';
  process.env.BOT_BRIDGE_SECRET = SECRET;
  global.fetch = async () => { throw new Error('sensitive internal socket detail'); };

  await assert.rejects(
    bridge.assertAvailable(),
    error => error.code === 'BOT_BRIDGE_UNAVAILABLE' &&
      !error.message.includes('sensitive internal socket detail')
  );
});
