'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = 'test-secret-user-me-message-count';
process.env.ADMIN_KEY = 'test-admin-key';
process.env.CONTAS_KEY = 'test-contas-key';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../models/Usuario');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const LidMapping = require('../models/LidMapping');
const apiRouter = require('./api');

const pn = '5511999999999@s.whatsapp.net';
const lid = '123456789@lid';
const idGrupo = '120363000000000000@g.us';
const idGrupo2 = '120363000000000001@g.us';
const petTeste = { type: 'bolsonaro', name: 'Miau', rarity: 'RARO', level: 3, xp: 12, happiness: 87, energy: 72, fullness: 65 };
let server;
let baseUrl;

const originals = {
  usuarioFindOne: Usuario.findOne,
  usuarioFind: Usuario.find,
  carteiraFind: CarteiraGrupo.find,
  carteiraAggregate: CarteiraGrupo.aggregate,
  lidFind: LidMapping.find,
  lidFindOne: LidMapping.findOne,
};

const usuarioPrincipal = {
  idWhatsApp: pn, tokenVersion: 0, username: 'usuario_teste', passwordHash: 'hash-de-teste',
  nome: 'Usuário Teste', email: 'teste-conta@example.com', xp: 0, level: 1,
  mensagens: 0, gold: 0, quizPoints: 0, xpHistory: {}, atividadeSemanal: Array(7).fill(0),
  inventory: {}, goldHistory: [], pet: null, mostrarTelefonePublico: true,
};

function queryResult(result) {
  let selectedFields = null;
  return {
    select(fields) {
      selectedFields = typeof fields === 'string' ? fields.split(/\s+/).filter(Boolean) : null;
      return this;
    },
    sort() { return this; },
    async lean() {
      if (!selectedFields || !result) return result;
      const project = item => Object.fromEntries(
        selectedFields.filter(field => Object.prototype.hasOwnProperty.call(item || {}, field))
          .map(field => [field, item[field]]),
      );
      return Array.isArray(result) ? result.map(project) : project(result);
    },
  };
}

Usuario.findOne = () => queryResult(usuarioPrincipal);
Usuario.find = query => queryResult(
  Array.isArray(query?.idWhatsApp?.$in) && query.idWhatsApp.$in.includes(lid)
    ? [
        { idWhatsApp: pn, mensagens: 12, quizPoints: 0 },
        { idWhatsApp: lid, mensagens: 18, quizPoints: 30 },
      ]
    : [],
);

CarteiraGrupo.find = query => {
  if (Array.isArray(query?.idWhatsApp?.$in) && query.idWhatsApp.$in.includes(lid)) {
    const regex = query.idGrupo?.$regex;
    if (!regex || !regex.test(idGrupo)) return queryResult([]);
    return queryResult([
      { idWhatsApp: pn, idGrupo, mensagens: 20, quizPoints: 20, xp: 40, pet: null },
      { idWhatsApp: lid, idGrupo, mensagens: 25, quizPoints: 25, xp: 80, pet: null },
      { idWhatsApp: pn, idGrupo: idGrupo2, mensagens: 0, quizPoints: 15, xp: 300, pet: petTeste },
    ]);
  }
  return queryResult([]);
};
CarteiraGrupo.aggregate = async () => [];
LidMapping.find = () => ({
  select() { return this; },
  async lean() { return [{ lid, pn }]; },
});
LidMapping.findOne = query => ({
  async lean() {
    const candidatos = query?.pn?.$in || [];
    return query?.lid === lid || candidatos.includes(pn) ? { lid, pn } : null;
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
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  Usuario.findOne = originals.usuarioFindOne;
  Usuario.find = originals.usuarioFind;
  CarteiraGrupo.find = originals.carteiraFind;
  CarteiraGrupo.aggregate = originals.carteiraAggregate;
  LidMapping.find = originals.lidFind;
  LidMapping.findOne = originals.lidFindOne;
  if (server) await new Promise(resolve => server.close(resolve));
});

test('GET /user/me consolida mensagens e Quiz e recupera pet salvo somente na carteira do grupo', async () => {
  const token = jwt.sign({ idWhatsApp: pn, tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1m' });
  const response = await fetch(`${baseUrl}/user/me`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.email, 'teste-conta@example.com', 'GET /user/me must return the authenticated account email');
  // Mensagens: 20 + 25; o contador por grupo é uma fonte alternativa à global.
  assert.equal(data.mensagens, 45);
  // Quiz: grupo A usa max(20,25), grupo B soma 15; isso supera o total global de 30.
  assert.equal(data.quizPoints, 40);
  assert.equal(data.pet.name, 'Miau');
  assert.equal(data.pet.type, 'bolsonaro');
  assert.equal(data.pet.level, 3);
});

test('GET /user/me does not expose private email through a temporary WhatsApp profile token', async () => {
  const token = jwt.sign({ idWhatsApp: pn, tokenType: 'profile', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1m' });
  const response = await fetch(`${baseUrl}/user/me`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.email, null);
});
