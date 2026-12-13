'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const { createApp } = require('../src/app');

const SECRET = 'tico-media-api-test-secret-with-more-than-32-characters';
const USER_ID = '5511999999999@s.whatsapp.net';
const PROFILE_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ORIGIN = 'https://tico-bot.github.io';

function createHarness() {
  const account = {
    _id: 'test-user',
    idWhatsApp: USER_ID,
    uid: PROFILE_ID,
    username: 'teste',
    passwordHash: 'hash',
    tokenVersion: 2,
  };
  let stored = null;
  let avatarUserLookups = 0;
  let avatarStoreReads = 0;

  const usersCollection = {
    async findOne(query) {
      if (query.uid === PROFILE_ID) avatarUserLookups += 1;
      if (query.idWhatsApp === USER_ID || query.uid === PROFILE_ID) return { ...account };
      return null;
    },
    async updateOne(filter, update) {
      assert.equal(filter.idWhatsApp, USER_ID);
      Object.assign(account, update.$set || {});
      return { acknowledged: true, modifiedCount: 1 };
    },
  };

  const avatarStore = {
    async save(profileId, data, contentType) {
      assert.equal(profileId, PROFILE_ID);
      stored = { data: Buffer.from(data), contentType, updatedAt: new Date() };
    },
    async get(profileId) {
      avatarStoreReads += 1;
      return profileId === PROFILE_ID ? stored : null;
    },
    async remove(profileId) {
      assert.equal(profileId, PROFILE_ID);
      stored = null;
      return 1;
    },
  };

  const app = createApp({
    usersCollection,
    avatarStore,
    config: { jwtSecret: SECRET, corsOrigins: [ORIGIN] },
  });

  return {
    app,
    account,
    getStored: () => stored,
    getAvatarReadCounts: () => ({ avatarUserLookups, avatarStoreReads }),
    token: (overrides = {}) => jwt.sign({
      idWhatsApp: USER_ID,
      tokenVersion: 2,
      ...overrides,
    }, SECRET, { expiresIn: '5m' }),
  };
}

async function withServer(harness, run) {
  const server = await new Promise((resolve, reject) => {
    const instance = harness.app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  try {
    await run('http://127.0.0.1:' + server.address().port);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function samplePng() {
  return sharp({
    create: {
      width: 20,
      height: 16,
      channels: 3,
      background: { r: 80, g: 120, b: 200 },
    },
  }).png().toBuffer();
}

test('health check informa o serviço', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    const response = await fetch(base + '/health');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', service: 'tico-media-api' });
  });
});

test('upload autentica, otimiza para WebP e atualiza a versão do usuário', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    const response = await fetch(base + '/api/user/avatar', {
      method: 'PUT',
      headers: {
        Origin: ORIGIN,
        Authorization: 'Bearer ' + harness.token(),
        'Content-Type': 'image/png',
      },
      body: await samplePng(),
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
    const result = await response.json();
    assert.equal(result.ok, true);
    assert.equal(result.profileId, PROFILE_ID);
    assert.ok(Number.isFinite(result.version));
    assert.ok(harness.account.avatarUpdatedAt instanceof Date);

    const stored = harness.getStored();
    assert.equal(stored.contentType, 'image/webp');
    assert.ok(stored.data.length > 0);
    assert.equal((await sharp(stored.data).metadata()).format, 'webp');
  });
});

test('leitura pública devolve a foto sem exigir sessão', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    await fetch(base + '/api/user/avatar', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + harness.token(),
        'Content-Type': 'image/png',
      },
      body: await samplePng(),
    });

    const avatarUrl = base + '/api/user/avatar/' + PROFILE_ID + '?v=1797100000000';
    const response = await fetch(avatarUrl, { headers: { Origin: ORIGIN } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/webp');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('cache-control'), /max-age=31536000/);
    assert.match(response.headers.get('cache-control'), /immutable/);
    assert.ok(Buffer.from(await response.arrayBuffer()).length > 0);

    const readsAfterFirstRequest = harness.getAvatarReadCounts();
    const repeated = await fetch(avatarUrl, { headers: { Origin: ORIGIN } });
    assert.equal(repeated.status, 200);
    assert.deepEqual(harness.getAvatarReadCounts(), readsAfterFirstRequest,
      'o segundo pedido deve ser servido do cache sem consultar MongoDB/GridFS');
  });
});

test('upload sem JWT é rejeitado e UID inválido não é consultado como imagem', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    const unauthorized = await fetch(base + '/api/user/avatar', {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: await samplePng(),
    });
    assert.equal(unauthorized.status, 401);

    const invalid = await fetch(base + '/api/user/avatar/not-a-uid');
    assert.equal(invalid.status, 400);
  });
});

test('remoção autenticada apaga a foto e atualiza avatarUpdatedAt', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    const upload = await fetch(base + '/api/user/avatar', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + harness.token(),
        'Content-Type': 'image/png',
      },
      body: await samplePng(),
    });
    assert.equal(upload.status, 200);

    const removed = await fetch(base + '/api/user/avatar', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + harness.token() },
    });
    assert.equal(removed.status, 200);
    assert.equal((await removed.json()).ok, true);

    const missing = await fetch(base + '/api/user/avatar/' + PROFILE_ID);
    assert.equal(missing.status, 404);
  });
});

test('token de uma versão antiga da sessão é rejeitado', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    const staleToken = harness.token({ tokenVersion: 1 });
    const response = await fetch(base + '/api/user/avatar', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + staleToken,
        'Content-Type': 'image/png',
      },
      body: await samplePng(),
    });
    assert.equal(response.status, 401);
  });
});
