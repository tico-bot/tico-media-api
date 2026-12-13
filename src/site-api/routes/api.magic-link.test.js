'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'magic-link-test-secret-with-sufficient-length-2026';

const express = require('express');
const jwt = require('jsonwebtoken');
const AuthToken = require('../models/AuthToken');
const Usuario = require('../models/Usuario');
const LidMapping = require('../models/LidMapping');
const apiRouter = require('./api');

const originalFindOne = AuthToken.findOne;
const originalFindOneAndUpdate = AuthToken.findOneAndUpdate;
const originalUsuarioFind = Usuario.find;
const originalUsuarioFindOne = Usuario.findOne;
const originalLidMappingFind = LidMapping.find;
let registroAtivo = null;
let registroTokenAtivo = null;
let usuariosAtivos = [];
let mapeamentosAtivos = [];
let ultimaConsulta = null;
let server;
let baseUrl;

AuthToken.findOne = query => {
  ultimaConsulta = query;
  return {
    select() { return this; },
    async lean() { return registroAtivo; },
  };
};

AuthToken.findOneAndUpdate = async () => registroTokenAtivo;
Usuario.find = query => ({
  select() { return this; },
  async lean() {
    const ids = query?.idWhatsApp?.$in || [];
    return usuariosAtivos.filter(usuario => ids.includes(usuario.idWhatsApp));
  },
});
Usuario.findOne = query => ({
  select() { return this; },
  async lean() {
    return usuariosAtivos.find(usuario => usuario.idWhatsApp === query?.idWhatsApp) || null;
  },
});
LidMapping.find = query => ({
  select() { return this; },
  async lean() {
    const conditions = Array.isArray(query?.$or) ? query.$or : [query];
    return mapeamentosAtivos.filter(mapping => conditions.some(condition =>
      condition?.pn?.$in?.includes(mapping.pn) || condition?.lid?.$in?.includes(mapping.lid)
    ));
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
  AuthToken.findOne = originalFindOne;
  AuthToken.findOneAndUpdate = originalFindOneAndUpdate;
  Usuario.find = originalUsuarioFind;
  Usuario.findOne = originalUsuarioFindOne;
  LidMapping.find = originalLidMappingFind;
  if (server) await new Promise(resolve => server.close(resolve));
});

test('atalho curto redireciona para o perfil e mantém a API de origem', async () => {
  const code = 'aBcD_123-xyz';
  registroAtivo = {
    token: 'token-temporario-de-teste',
    apiUrl: 'https://quiet-river.trycloudflare.com/api',
  };

  const response = await fetch(`${baseUrl}/q/${code}`, { redirect: 'manual' });
  assert.equal(response.status, 302);

  const destino = new URL(response.headers.get('location'));
  assert.equal(destino.origin, 'https://tico-bot.github.io');
  assert.equal(destino.pathname, '/tico-bot-site/perfil.html');
  assert.equal(destino.searchParams.get('token'), registroAtivo.token);
  assert.equal(destino.searchParams.get('api'), registroAtivo.apiUrl);

  assert.equal(
    ultimaConsulta.shortCodeHash,
    crypto.createHash('sha256').update(code).digest('hex'),
    'a API deve consultar somente o hash do código curto',
  );
  assert.equal(ultimaConsulta.usado, false);
  assert.ok(ultimaConsulta.expiresAt.$gt instanceof Date);
  assert.equal(response.headers.get('cache-control'), 'no-store, no-cache, must-revalidate, private');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(response.headers.get('x-robots-tag'), /noindex/);
});

test('código curto inválido é recusado antes da consulta ao banco', async () => {
  ultimaConsulta = null;
  const response = await fetch(`${baseUrl}/q/codigo-invalido`);
  assert.equal(response.status, 410);
  assert.equal(ultimaConsulta, null);
});

test('atalho inexistente, expirado ou já utilizado não revela dados de autenticação', async () => {
  registroAtivo = null;
  const response = await fetch(`${baseUrl}/q/aBcD_123-xyz`);
  assert.equal(response.status, 410);
  assert.deepEqual(await response.json(), {
    error: 'Este link é inválido, expirou ou já foi utilizado.',
  });
});

test('atalho não redireciona para uma API fora de HTTPS ou com origem inválida', async () => {
  registroAtivo = {
    token: 'token-temporario-de-teste',
    apiUrl: 'http://evil.example/api',
  };
  const response = await fetch(`${baseUrl}/q/aBcD_123-xyz`, { redirect: 'manual' });
  assert.equal(response.status, 410);
});

test('login do /meupainel escolhe a conta social do PN vinculado, não o perfil LID legado', async () => {
  const lid = '123456789012345@lid';
  const pn = '5511999999999@s.whatsapp.net';
  const telefone = '5511999999999';
  registroTokenAtivo = {
    _id: 'auth-token-test',
    token: 'magic-profile-token',
    idWhatsApp: lid,
    telefone,
  };
  mapeamentosAtivos = [{ lid, pn }];
  usuariosAtivos = [
    { idWhatsApp: lid, nome: 'Perfil legado', telefone, tokenVersion: 2 },
    {
      idWhatsApp: pn,
      nome: 'Conta do site',
      username: 'conta-correta',
      passwordHash: 'hash',
      telefone,
      tokenVersion: 7,
    },
  ];

  const response = await fetch(`${baseUrl}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'magic-profile-token' }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  const session = jwt.verify(data.jwt, process.env.JWT_SECRET);

  assert.equal(session.tokenType, 'profile', 'o link do /meupainel não deve conceder login de conta');
  assert.equal(session.idWhatsApp, pn, 'a sessão deve apontar para o mesmo cadastro social do número');
  assert.equal(session.tokenVersion, 7, 'a sessão deve usar a versão do cadastro escolhido');
});

test('links antigos com telefone N/D resolvem a conta pelo vínculo PN/LID oficial', async () => {
  const lid = '987654321098765@lid';
  const pn = '5511888777666@s.whatsapp.net';
  registroTokenAtivo = {
    _id: 'auth-token-antigo',
    token: 'magic-profile-token-antigo',
    idWhatsApp: lid,
    telefone: 'N/D',
  };
  mapeamentosAtivos = [{ lid, pn }];
  usuariosAtivos = [
    { idWhatsApp: lid, nome: 'Perfil legado', telefone: 'N/D', tokenVersion: 1 },
    {
      idWhatsApp: pn,
      nome: 'Conta social vinculada',
      username: 'conta-vinculada',
      passwordHash: 'hash',
      telefone: '5511888777666',
      tokenVersion: 4,
    },
  ];

  const response = await fetch(`${baseUrl}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'magic-profile-token-antigo' }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  const session = jwt.verify(data.jwt, process.env.JWT_SECRET);

  assert.equal(session.idWhatsApp, pn);
  assert.equal(session.tokenVersion, 4);
  assert.equal(session.tokenType, 'profile', 'links antigos continuam limitados ao perfil');
});

test('conta sem cadastro social continua recebendo token restrito de perfil', async () => {
  const pn = '5511777666555@s.whatsapp.net';
  registroTokenAtivo = {
    _id: 'auth-token-sem-conta-social',
    token: 'magic-profile-limited-token',
    idWhatsApp: pn,
    telefone: '5511777666555',
  };
  mapeamentosAtivos = [];
  usuariosAtivos = [
    { idWhatsApp: pn, nome: 'Usuário sem conta social', telefone: '5511777666555', tokenVersion: 3 },
  ];

  const response = await fetch(`${baseUrl}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'magic-profile-limited-token' }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  const session = jwt.verify(data.jwt, process.env.JWT_SECRET);

  assert.equal(session.idWhatsApp, pn);
  assert.equal(session.tokenVersion, 3);
  assert.equal(session.tokenType, 'profile', 'sem username e passwordHash, o link não libera a conta social');
});
