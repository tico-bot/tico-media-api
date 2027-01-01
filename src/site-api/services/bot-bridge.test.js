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

test('solicita a pré-visualização do comunicado pela ponte assinada', async () => {
  process.env.NODE_ENV = 'production';
  process.env.BOT_INTERNAL_API_URL = 'https://bot.example/internal/bot';
  process.env.BOT_BRIDGE_SECRET = SECRET;

  const expected = { preview: '┏┉ cabeçalho compacto ┉┓' };
  let request;
  global.fetch = async (url, options) => {
    request = { url: new URL(url), options };
    return new Response(JSON.stringify(expected), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  assert.deepEqual(await bridge.previewMessage({ text: 'FELIZ NATAL' }), expected);
  assert.equal(request.url.href, 'https://bot.example/internal/bot/preview-message');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.body, JSON.stringify({ text: 'FELIZ NATAL' }));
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

test('economy corrections use signed central endpoint and preserve safe policy rejection', async () => {
  process.env.NODE_ENV = 'production';
  process.env.BOT_INTERNAL_API_URL = 'https://bot.example/internal/bot';
  process.env.BOT_BRIDGE_SECRET = SECRET;
  let request;
  global.fetch = async (url, options) => {
    request = { url: new URL(url), options };
    return new Response(JSON.stringify({ error: 'Prata nao esta a venda.' }), { status: 403 });
  };
  const payload = { actorId: '5511000000001@s.whatsapp.net', action: 'remove', payload: { operacao: 'dar' } };
  await assert.rejects(bridge.runEconomyCorrection(payload), error => error.statusCode === 403 && /Prata nao esta/.test(error.message));
  assert.equal(request.url.href, 'https://bot.example/internal/bot/economy/correction');
  assert.deepEqual(JSON.parse(request.options.body), payload);
  assert.match(request.options.headers['X-Tico-Signature'], /^[a-f0-9]{64}$/);
});


test('imagem exige suporte explícito do bot e usa endpoint exclusivo sem fallback', async () => {
  process.env.NODE_ENV = 'production';
  process.env.BOT_INTERNAL_API_URL = 'https://bot.example/internal/bot';
  process.env.BOT_BRIDGE_SECRET = SECRET;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ path: new URL(url).pathname, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ online: true }), { status: 200 });
  };
  await assert.rejects(bridge.assertAvailable({ image: true }), e => e.code === 'BOT_BRIDGE_IMAGE_UNAVAILABLE');
  assert.equal(await bridge.assertAvailable(), true);
  const payload = { jid: '120363000000000001@g.us', text: 'Feliz 2027', imageBase64: 'abcd' };
  await bridge.sendImageMessage(payload);
  assert.deepEqual(requests.at(-1), { path: '/internal/bot/send-image-message', body: payload });
});
