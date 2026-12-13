'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'group-interface-api-test-secret-2026';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../models/Usuario');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const GrupoConfig = require('../models/GrupoConfig');
const apiRouter = require('./api');

const groupId = '120363000000000001@g.us';
const adminId = '5511999999999@s.whatsapp.net';
const adminAccount = { idWhatsApp: adminId, role: 'admin', tokenVersion: 0, banido: false };
const adminToken = jwt.sign(
  { idWhatsApp: adminId, tokenVersion: 0, tokenType: 'admin-session', role: 'admin', sessionId: 'group-interface-test' },
  process.env.JWT_SECRET,
  { expiresIn: '5m' }
);

const originals = {
  usuarioFindOne: Usuario.findOne,
  aggregate: CarteiraGrupo.aggregate,
  updateMany: CarteiraGrupo.updateMany,
  find: GrupoConfig.find,
  findOneAndUpdate: GrupoConfig.findOneAndUpdate,
};

let server;
let baseUrl;
let configDoc;
let carteiraUpdates;
let configUpdates;
let gruposAgregados;

test.before(async () => {
  configDoc = { idGrupo: groupId, modoInterface: 'tradicional' };
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => ({ ...adminAccount }),
  });
  carteiraUpdates = [];
  configUpdates = [];
  gruposAgregados = [
    { _id: groupId, membros: 4, xpTotal: 120, mensagens: {} },
    { _id: '120363000000000002@g.us', membros: 2, xpTotal: 30, mensagens: {} },
  ];

  CarteiraGrupo.aggregate = async () => gruposAgregados;
  CarteiraGrupo.updateMany = async (...args) => {
    carteiraUpdates.push(args);
    return { acknowledged: true, modifiedCount: 1 };
  };
  GrupoConfig.find = () => ({
    lean: async () => [
      { idGrupo: groupId, modoInterface: configDoc.modoInterface },
    ],
  });
  GrupoConfig.findOneAndUpdate = async (filter, update, options) => {
    configUpdates.push({ filter, update, options });
    configDoc = { ...configDoc, ...(update.$set || {}) };
    return configDoc;
  };

  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  Usuario.findOne = originals.usuarioFindOne;
  CarteiraGrupo.aggregate = originals.aggregate;
  CarteiraGrupo.updateMany = originals.updateMany;
  GrupoConfig.find = originals.find;
  GrupoConfig.findOneAndUpdate = originals.findOneAndUpdate;
  if (server) await new Promise(resolve => server.close(resolve));
});

async function patchConfig(body) {
  return fetch(`${baseUrl}/admin/grupo/${encodeURIComponent(groupId)}/config`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

test('GET /grupos exposes the saved interface mode and defaults missing groups to traditional', async () => {
  configDoc.modoInterface = 'interativo';
  const response = await fetch(`${baseUrl}/grupos`);
  assert.equal(response.status, 200);
  const { grupos } = await response.json();

  assert.equal(grupos[0].config.modoInterface, 'interativo');
  assert.equal(grupos[1].config.modoInterface, 'tradicional');
  configDoc.modoInterface = 'tradicional';
});

test('admin can activate interactive mode directly in GrupoConfig', async () => {
  const response = await patchConfig({ modoInterface: 'interativo' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(configDoc.modoInterface, 'interativo');
  assert.equal(configUpdates.at(-1).filter.idGrupo, groupId);
  assert.deepEqual(configUpdates.at(-1).update, { $set: { modoInterface: 'interativo' } });
  assert.equal(configUpdates.at(-1).options.runValidators, true);
  assert.equal(carteiraUpdates.length, 0, 'modoInterface não deve ser gravado nas carteiras individuais');
});

test('admin can return a group to traditional mode', async () => {
  const response = await patchConfig({ modoInterface: 'tradicional' });
  assert.equal(response.status, 200);
  assert.equal(configDoc.modoInterface, 'tradicional');
  assert.deepEqual(configUpdates.at(-1).update, { $set: { modoInterface: 'tradicional' } });
});

test('API rejects unsupported interface modes without changing the saved preference', async () => {
  const before = configDoc.modoInterface;
  const countBefore = configUpdates.length;
  const response = await patchConfig({ modoInterface: 'automatico' });

  assert.equal(response.status, 400);
  assert.equal(configDoc.modoInterface, before);
  assert.equal(configUpdates.length, countBefore);
});
