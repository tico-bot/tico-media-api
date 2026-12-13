'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-secret-for-profile-bio-route';
process.env.ADMIN_KEY = 'test-admin-key';
process.env.CONTAS_KEY = 'test-contas-key';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../models/Usuario');
const apiRouter = require('./api');

const idWhatsApp = '5511999999999@s.whatsapp.net';
const originals = { findOne: Usuario.findOne, findOneAndUpdate: Usuario.findOneAndUpdate };
let server;
let baseUrl;
let savedBio = null;

Usuario.findOne = () => ({
  select() { return this; },
  async lean() { return { idWhatsApp, username: 'profile-user', passwordHash: 'hash', tokenVersion: 0 }; },
});
Usuario.findOneAndUpdate = (filter, update, options) => ({
  select() { return this; },
  async lean() {
    savedBio = update.$set.bio;
    return { bio: savedBio };
  },
});

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port + '/api';
});

test.after(async () => {
  Usuario.findOne = originals.findOne;
  Usuario.findOneAndUpdate = originals.findOneAndUpdate;
  if (server) await new Promise(resolve => server.close(resolve));
});

function token() {
  return jwt.sign({ idWhatsApp, tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1m' });
}

async function patchBio(bio, authorization = token()) {
  return fetch(baseUrl + '/user/bio', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + authorization },
    body: JSON.stringify({ bio }),
  });
}

test('updates a trimmed profile bio for the authenticated user', async () => {
  const response = await patchBio('  Olá, sou participante do Tico Bot.  ');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { bio: 'Olá, sou participante do Tico Bot.' });
  assert.equal(savedBio, 'Olá, sou participante do Tico Bot.');
});

test('accepts an empty bio to remove the public presentation', async () => {
  const response = await patchBio('   ');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { bio: null });
  assert.equal(savedBio, null);
});

test('rejects invalid or overlong bios without persisting them', async () => {
  for (const bio of [null, 12, 'x'.repeat(151)]) {
    savedBio = 'unchanged';
    const response = await patchBio(bio);
    assert.equal(response.status, 400);
    assert.equal(savedBio, 'unchanged');
  }
});

test('requires an authenticated session to update the bio', async () => {
  const response = await patchBio('Uma apresentação', '');
  assert.equal(response.status, 401);
});
