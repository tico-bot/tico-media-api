'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-secret-for-ranking-route';
process.env.ADMIN_KEY = 'test-admin-key';
process.env.CONTAS_KEY = 'test-contas-key';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../models/Usuario');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const LidMapping = require('../models/LidMapping');
const profileAvatarStore = require('../services/profile-avatar-store');
const { limparCacheRankingGlobal } = require('../services/ranking-service');
const apiRouter = require('./api');

const idWhatsApp = '279319674941659@lid';
const idGrupo = '120363409568918044@g.us';
const nomeGrupo = 'Resenha obscura';
const mensagensGlobais = 1528;
let mostrarTelefonePublico = true;
const telefoneTeste = '5511888777666';
const pnJidTeste = `${telefoneTeste}@s.whatsapp.net`;
let walletJid = idWhatsApp;
let resolverAliasPn = false;
let rankingRows = null;
let rankingUsers = null;
let rankingAggregateCalls = 0;
const bioTeste = 'Gosto de jogos e filosofia.';

const originals = {
  usuarioAggregate: Usuario.aggregate,
  usuarioFind: Usuario.find,
  usuarioFindOne: Usuario.findOne,
  carteiraAggregate: CarteiraGrupo.aggregate,
  carteiraFind: CarteiraGrupo.find,
  lidMappingFind: LidMapping.find,
  avatarListMetadata: profileAvatarStore.listMetadata,
};

let server;
let baseUrl;

Usuario.aggregate = async () => [{ _id: null, totalMensagens: mensagensGlobais }];
Usuario.find = query => ({
  select() { return this; },
  async lean() {
    if (rankingUsers) {
      const requested = query?.idWhatsApp?.$in;
      return rankingUsers.filter(user => !Array.isArray(requested) || requested.includes(user.idWhatsApp));
    }
    if (Array.isArray(query?.idWhatsApp?.$in) && !query.idWhatsApp.$in.includes(idWhatsApp)) return [];
    return [{
      idWhatsApp,
      nome: 'Usuário de teste',
      displayName: 'Nome público',
      telefone: telefoneTeste,
      bio: bioTeste,
      mostrarTelefonePublico,
      username: null,
      mensagens: mensagensGlobais,
    }];
  },
});
Usuario.findOne = () => ({
  select() { return this; },
  async lean() { return { idWhatsApp, tokenVersion: 0, username: null, passwordHash: null }; },
});
LidMapping.find = () => ({ select() { return this; }, async lean() { return resolverAliasPn ? [{ lid: idWhatsApp, pn: pnJidTeste }] : []; } });
CarteiraGrupo.aggregate = async pipeline => {
  rankingAggregateCalls += 1;
  const match = pipeline[0]?.$match || {};
  if (Array.isArray(match.idGrupo?.$in)) {
    return [{ _id: idGrupo, nomeCustom: null, nomeGrupo }];
  }
  if (match.idGrupo?.$regex) {
    const group = pipeline.find(stage => stage.$group)?.$group || {};
    if (group._id === '$idWhatsApp') {
      return (rankingRows || [{ _id: walletJid, xp: 9150, gold: 59516006427, mensagens: 0 }]).map(row => ({ _id: row._id, carteiras: row.carteiras || [{ idGrupo, xp: row.xp, gold: row.gold, mensagens: row.mensagens }] }));
    }
    return [{
      _id: null,
      totalMensagens: 0,
      totalUsuarios: rankingRows ? rankingRows.map(item => item._id) : [walletJid],
    }];
  }
  return [];
};
CarteiraGrupo.find = query => {
  if (query?.$or) {
    return {
      sort() { return this; },
      async lean() {
        return [{ idWhatsApp, idGrupo, xp: 9150, level: 30, gold: 59516006427, mensagens: 0 }];
      },
    };
  }
  if (query?.idGrupo === idGrupo) {
    return {
      sort() { return this; },
      async lean() {
        if (rankingRows?.some(row => Array.isArray(row.carteiras))) return rankingRows.flatMap(row => (row.carteiras || []).filter(wallet => wallet.idGrupo === query.idGrupo).map(wallet => ({ ...wallet, idWhatsApp: row._id })));
        return [{ idWhatsApp: walletJid, idGrupo, xp: 9150, level: 30, gold: 59516006427, mensagens: 0 }];
      },
    };
  }
  return { select() { return this; }, async lean() { return []; } };
};

test.beforeEach(() => {
  limparCacheRankingGlobal();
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
  Usuario.aggregate = originals.usuarioAggregate;
  Usuario.find = originals.usuarioFind;
  Usuario.findOne = originals.usuarioFindOne;
  CarteiraGrupo.aggregate = originals.carteiraAggregate;
  CarteiraGrupo.find = originals.carteiraFind;
  LidMapping.find = originals.lidMappingFind;
  profileAvatarStore.listMetadata = originals.avatarListMetadata;
  if (server) await new Promise(resolve => server.close(resolve));
});

test('ranking global não importa mensagens do usuário quando as carteiras de grupo têm zero', async () => {
  const response = await fetch(baseUrl + '/user/ranking?limit=10');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ranking[0].avatarAvailable, false);
  assert.equal(data.ranking[0].mensagens, 0);
  assert.equal(data.totalMensagens, 0);
});

test('cada critério produz uma classificação global ordenada com os contadores consolidados', async () => {
  const idA = '5511999990001@s.whatsapp.net';
  const idB = '5511999990002@s.whatsapp.net';
  const idC = '5511999990003@s.whatsapp.net';
  rankingRows = [
    { _id: idA, xp: 150, gold: 100, mensagens: 2 },
    { _id: idB, xp: 900, gold: 500, mensagens: 50 },
    { _id: idC, xp: 80, gold: 900, mensagens: 20 },
  ];
  rankingUsers = [
    { idWhatsApp: idA, displayName: 'Alice', mensagens: 120, mostrarTelefonePublico: false },
    { idWhatsApp: idB, displayName: 'Bruno', mensagens: 5, mostrarTelefonePublico: false },
    { idWhatsApp: idC, displayName: 'Carla', mensagens: 1, mostrarTelefonePublico: false },
  ];

  try {
    const xpResponse = await fetch(baseUrl + '/user/ranking?sort=xp&limit=10');
    const goldResponse = await fetch(baseUrl + '/user/ranking?sort=gold&limit=10');
    const messagesResponse = await fetch(baseUrl + '/user/ranking?sort=mensagens&limit=10');
    const [xpData, goldData, messagesData] = await Promise.all([
      xpResponse.json(), goldResponse.json(), messagesResponse.json(),
    ]);

    assert.deepEqual(xpData.ranking.map(user => user.nome), ['Bruno', 'Alice', 'Carla']);
    assert.deepEqual(goldData.ranking.map(user => user.nome), ['Carla', 'Bruno', 'Alice']);
    assert.deepEqual(messagesData.ranking.map(user => user.nome), ['Bruno', 'Carla', 'Alice']);
    assert.deepEqual(messagesData.ranking.map(user => user.posicao), [1, 2, 3]);
    assert.equal(messagesData.ranking[0].mensagens, 50);
    assert.equal(messagesData.totalMensagens, 72);
    assert.equal(typeof xpData.ranking[0].xpProgresso, 'number');
    assert.equal(Object.hasOwn(xpData.ranking[0], 'idWhatsApp'), false);
  } finally {
    rankingRows = null;
    rankingUsers = null;
  }
});

test('a base global do ranking é agregada uma vez e reutilizada entre critérios', async () => {
  rankingRows = [
    { _id: '5511999990001@s.whatsapp.net', xp: 100, gold: 700, mensagens: 4 },
    { _id: '5511999990002@s.whatsapp.net', xp: 300, gold: 200, mensagens: 9 },
  ];
  const before = rankingAggregateCalls;
  try {
    const [xpResponse, goldResponse] = await Promise.all([
      fetch(baseUrl + '/user/ranking?sort=xp&limit=10'),
      fetch(baseUrl + '/user/ranking?sort=gold&limit=10'),
    ]);
    assert.equal(xpResponse.status, 200);
    assert.equal(goldResponse.status, 200);
    const [xpData, goldData] = await Promise.all([xpResponse.json(), goldResponse.json()]);
    assert.equal(xpData.ranking.length, 2);
    assert.equal(goldData.sortBy, 'gold');
    assert.equal(rankingAggregateCalls - before, 1,
      'XP e Prata devem compartilhar as duas agregações da base, em vez de repeti-las');
  } finally {
    rankingRows = null;
    rankingUsers = null;
  }
});

test('a rota de ranking valida critério e limite antes de consultar os dados', async () => {
  const invalidSort = await fetch(baseUrl + '/user/ranking?sort=telefone');
  const invalidLimit = await fetch(baseUrl + '/user/ranking?limit=abc');
  assert.equal(invalidSort.status, 400);
  assert.deepEqual((await invalidSort.json()).allowedSorts, ['xp', 'gold', 'mensagens']);
  assert.equal(invalidLimit.status, 400);
});

test('ranking usa o identificador central e prioriza o perfil social sobre o cadastro PN/LID legado', async () => {
  const uidLegado = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const uidSocial = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  walletJid = idWhatsApp;
  resolverAliasPn = true;
  rankingRows = [{ _id: idWhatsApp, xp: 500, gold: 20, mensagens: 5 }];
  rankingUsers = [
    {
      idWhatsApp,
      uid: uidLegado,
      nome: 'Cadastro legado LID',
      mensagens: 5,
      mostrarTelefonePublico: true,
    },
    {
      idWhatsApp: pnJidTeste,
      uid: uidSocial,
      username: 'felipe',
      displayName: 'Perfil social',
      avatarUpdatedAt: new Date('2026-12-12T18:00:00.000Z'),
      bio: bioTeste,
      mensagens: 5,
      mostrarTelefonePublico: true,
    },
  ];

  profileAvatarStore.listMetadata = async profileIds => {
    assert.ok(profileIds.includes(uidSocial));
    return new Map([[uidSocial, {
      updatedAt: new Date('2026-12-12T18:00:00.000Z'),
      contentType: 'image/webp',
    }]]);
  };

  try {
    const response = await fetch(baseUrl + '/user/ranking?limit=10');
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.ranking[0].username, 'felipe');
    assert.equal(data.ranking[0].profileId, uidSocial);
    assert.equal(data.ranking[0].avatarAvailable, true);
    assert.equal(data.ranking[0].avatarVersion, new Date('2026-12-12T18:00:00.000Z').getTime());
  } finally {
    profileAvatarStore.listMetadata = originals.avatarListMetadata;
    walletJid = idWhatsApp;
    resolverAliasPn = false;
    rankingRows = null;
    rankingUsers = null;
  }
});

test('ranking público inclui telefone e bio quando a pessoa permite exibição', async () => {
  mostrarTelefonePublico = true;
  const response = await fetch(baseUrl + '/user/ranking?limit=10');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ranking[0].nome, 'Nome público');
  assert.equal(data.ranking[0].telefone, telefoneTeste);
  assert.equal(data.ranking[0].telefoneOculto, false);
  assert.equal(data.ranking[0].bio, bioTeste);
  assert.equal(Object.hasOwn(data.ranking[0], 'idWhatsApp'), false, 'não deve expor o identificador interno');
});

test('ranking público respeita a preferência de ocultar telefone sem apagar a bio', async () => {
  mostrarTelefonePublico = false;
  const response = await fetch(baseUrl + '/user/ranking?limit=10');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ranking[0].telefone, null);
  assert.equal(data.ranking[0].telefoneOculto, true);
  assert.equal(data.ranking[0].bio, bioTeste);
  mostrarTelefonePublico = true;
});

test('rankings resolvem PN-backed wallets até o perfil LID e respeitam telefone oculto e bio', async () => {
  walletJid = pnJidTeste;
  resolverAliasPn = true;
  mostrarTelefonePublico = false;
  try {
    const globalResponse = await fetch(baseUrl + '/user/ranking?limit=10');
    assert.equal(globalResponse.status, 200);
    const globalData = await globalResponse.json();
    assert.equal(globalData.ranking[0].nome, 'Nome público');
    assert.equal(globalData.ranking[0].telefone, null);
    assert.equal(globalData.ranking[0].telefoneOculto, true);
    assert.equal(globalData.ranking[0].bio, bioTeste);

    const groupResponse = await fetch(baseUrl + '/user/ranking/grupo?jid=' + encodeURIComponent(idGrupo));
    assert.equal(groupResponse.status, 200);
    const groupData = await groupResponse.json();
    assert.equal(groupData.ranking[0].telefone, null);
    assert.equal(groupData.ranking[0].telefoneOculto, true);
    assert.equal(groupData.ranking[0].bio, bioTeste);
  } finally {
    walletJid = idWhatsApp;
    resolverAliasPn = false;
    mostrarTelefonePublico = true;
  }
});

test('ranking de grupos mostra nomeGrupo salvo, não o JID numérico', async () => {
  const token = jwt.sign({ idWhatsApp, tokenVersion: 0, tokenType: 'profile' }, process.env.JWT_SECRET, { expiresIn: '1m' });
  const response = await fetch(baseUrl + '/user/grupos/' + encodeURIComponent(idWhatsApp), {
    headers: { Authorization: 'Bearer ' + token },
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.grupos[0].nome, nomeGrupo);
  assert.equal(data.grupos[0].nome, 'Resenha obscura');
});

test('ranking conta PN/LID uma vez no mesmo grupo e soma grupos distintos', async () => {
  resolverAliasPn = true;
  rankingRows = [
    { _id: idWhatsApp, carteiras: [{ idGrupo, xp: 100, gold: 5, mensagens: 20 }] },
    { _id: pnJidTeste, carteiras: [
      { idGrupo, xp: 80, gold: 7, mensagens: 18 },
      { idGrupo: '120363000000000002@g.us', xp: 30, gold: 3, mensagens: 11 },
    ] },
  ];
  rankingUsers = [
    { idWhatsApp, nome: 'Legado', mensagens: 9999, mostrarTelefonePublico: false },
    { idWhatsApp: pnJidTeste, username:'fixture', displayName:'Conta única', mensagens: 7777, mostrarTelefonePublico: false },
  ];
  try {
    const response = await fetch(baseUrl + '/user/ranking?sort=mensagens&limit=10');
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.total, 1);
    assert.equal(data.ranking.length, 1);
    assert.equal(data.ranking[0].mensagens, 31);
    assert.equal(data.totalMensagens, 31);
    assert.equal(data.ranking[0].username, 'fixture');
    assert.equal(data.ranking[0].xp, 130);
    assert.equal(data.ranking[0].gold, 10);
    const local = await (await fetch(baseUrl + '/user/ranking/grupo?jid=' + encodeURIComponent(idGrupo))).json();
    assert.equal(local.total, 1);
    assert.equal(local.ranking[0].mensagens, 20, 'mesma contagem do grupo que aparece no comando');
  } finally {
    resolverAliasPn = false;
    rankingRows = null;
    rankingUsers = null;
  }
});
