'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'profile-avatar-route-test-secret-2026';
process.env.ADMIN_KEY = 'profile-avatar-admin-test-key';
process.env.CONTAS_KEY = 'profile-avatar-contas-test-key';

const express = require('express');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const Usuario = require('../models/Usuario');
const avatarStore = require('../services/profile-avatar-store');
const apiRouter = require('./api');

const userId = '5511999999999@s.whatsapp.net';
const profileId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const account = {
  _id: 'user-test-id',
  idWhatsApp: userId,
  uid: profileId,
  username: 'avatar-test',
  passwordHash: 'hash',
  tokenVersion: 0,
};

function query(value) {
  return {
    select() { return this; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
}

async function withServer(run) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', apiRouter);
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

test('upload, leitura pública e remoção de foto de perfil usam o UID público', async () => {
  const originalFindOne = Usuario.findOne;
  const originalFindOneAndUpdate = Usuario.findOneAndUpdate;
  const originalSave = avatarStore.save;
  const originalGet = avatarStore.get;
  const originalRemove = avatarStore.remove;
  let stored = null;

  Usuario.findOne = () => query(account);
  Usuario.findOneAndUpdate = (filter, update) => {
    assert.equal(filter.idWhatsApp, userId);
    Object.assign(account, update.$set || {});
    return query({ ...account });
  };
  avatarStore.save = async (id, data, contentType) => {
    assert.equal(id, profileId);
    stored = { data: Buffer.from(data), contentType, updatedAt: new Date() };
    return { updatedAt: stored.updatedAt };
  };
  avatarStore.get = async id => id === profileId ? stored : null;
  avatarStore.remove = async id => {
    assert.equal(id, profileId);
    stored = null;
    return 1;
  };

  try {
    const token = jwt.sign({ idWhatsApp: userId, tokenVersion: 0 }, process.env.JWT_SECRET);
    const image = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 245, g: 245, b: 245 } },
    }).png().toBuffer();

    await withServer(async base => {
      const upload = await fetch(base + '/api/user/avatar', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'image/png',
        },
        body: image,
      });
      assert.equal(upload.status, 200);
      const uploadData = await upload.json();
      assert.equal(uploadData.profileId, profileId);
      assert.equal(uploadData.version, account.avatarUpdatedAt.getTime());
      assert.equal(stored.contentType, 'image/webp');
      assert.ok(stored.data.length > 0);

      const photo = await fetch(base + '/api/user/avatar/' + profileId);
      assert.equal(photo.status, 200);
      assert.equal(photo.headers.get('content-type'), 'image/webp');
      assert.equal(photo.headers.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(Buffer.from(await photo.arrayBuffer()), stored.data);

      const removed = await fetch(base + '/api/user/avatar', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ' + token },
      });
      assert.equal(removed.status, 200);
      assert.equal(stored, null);
      assert.ok(account.avatarUpdatedAt instanceof Date, 'a remoção também gera uma nova versão para invalidar o cache');

      const missing = await fetch(base + '/api/user/avatar/' + profileId);
      assert.equal(missing.status, 404);
      assert.equal(missing.headers.get('cache-control'), 'no-store');
    });
  } finally {
    Usuario.findOne = originalFindOne;
    Usuario.findOneAndUpdate = originalFindOneAndUpdate;
    avatarStore.save = originalSave;
    avatarStore.get = originalGet;
    avatarStore.remove = originalRemove;
  }
});

test('upload exige sessão e rejeita tipos não suportados', async () => {
  const originalFindOne = Usuario.findOne;
  Usuario.findOne = () => query(account);
  try {
    await withServer(async base => {
    const unauthenticated = await fetch(base + '/api/user/avatar', {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from('not-an-image'),
    });
    assert.equal(unauthenticated.status, 401);

    const token = jwt.sign({ idWhatsApp: userId, tokenVersion: 0 }, process.env.JWT_SECRET);
    const unsupported = await fetch(base + '/api/user/avatar', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'image/gif',
      },
      body: Buffer.from('GIF89a'),
    });
    assert.equal(unsupported.status, 415);
    });
  } finally {
    Usuario.findOne = originalFindOne;
  }
});

test('leitura pública valida o identificador do perfil', async () => {
  await withServer(async base => {
    const response = await fetch(base + '/api/user/avatar/not-a-uid');
    assert.equal(response.status, 400);
  });
});
