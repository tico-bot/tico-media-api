'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-game-routes';
process.env.ADMIN_KEY = 'test-admin-key';
process.env.CONTAS_KEY = 'test-contas-key';

const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const Usuario = require('../models/Usuario');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const LidMapping = require('../models/LidMapping');
const JogoRequest = require('../models/JogoRequest');
const apiRouter = require('./api');

const idWhatsApp = '5511999999999@s.whatsapp.net';
const idGrupo = '120363409568918044@g.us';
const originals = {
  usuarioFindOne: Usuario.findOne,
  carteiraFind: CarteiraGrupo.find,
  lidFindOne: LidMapping.findOne,
  lidFind: LidMapping.find,
};

let server;
let baseUrl;
let databaseLookups = 0;

Usuario.findOne = () => ({
  select() { return this; },
  async lean() {
    return { idWhatsApp, username: null, passwordHash: null, tokenVersion: 0 };
  },
});
CarteiraGrupo.find = () => {
  databaseLookups++;
  throw new Error('A validação inválida não deveria consultar carteiras.');
};
LidMapping.findOne = () => {
  databaseLookups++;
  throw new Error('A validação inválida não deveria consultar mapeamentos LID.');
};
LidMapping.find = () => {
  databaseLookups++;
  throw new Error('A validação inválida não deveria consultar mapeamentos LID.');
};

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
  CarteiraGrupo.find = originals.carteiraFind;
  LidMapping.findOne = originals.lidFindOne;
  LidMapping.find = originals.lidFind;
  if (server) await new Promise(resolve => server.close(resolve));
});

async function post(path, body, actingUser = idWhatsApp) {
  const token = jwt.sign({ idWhatsApp: actingUser, tokenVersion: 0, tokenType: 'profile' }, process.env.JWT_SECRET, { expiresIn: '1m' });
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

test('slots rejeita aposta abaixo do mínimo e números não inteiros/ambíguos', async () => {
  for (const aposta of [0, 9, 10.5, '10abc', '1e2']) {
    const response = await post('/cassino/slots', { idGrupo, aposta });
    assert.equal(response.status, 400, `deveria rejeitar aposta ${JSON.stringify(aposta)}`);
  }
});

test('slots rejeita grupos inválidos e aposta acima do limite', async () => {
  const grupoResponse = await post('/cassino/slots', { idGrupo: 'não-é-um-grupo', aposta: 10 });
  assert.equal(grupoResponse.status, 400);
  const limiteResponse = await post('/cassino/slots', { idGrupo, aposta: 100001 });
  assert.equal(limiteResponse.status, 400);
});

test('Cara ou Coroa está disponível na API local e rejeita escolhas e valores inválidos', async () => {
  const testUser = '5511888888888@s.whatsapp.net';
  const requestId = '123e4567-e89b-42d3-a456-426614174000';

  for (const escolha of [-1, 2, 1.5, '1x']) {
    const response = await post('/cassino/cara-ou-coroa', {
      idGrupo, escolha, aposta: 10, requestId,
    }, testUser);
    assert.equal(response.status, 400, 'deveria rejeitar escolha ' + JSON.stringify(escolha));
  }

  for (const aposta of [9, 10.5, '10abc', 100001]) {
    const response = await post('/cassino/cara-ou-coroa', {
      idGrupo, escolha: 0, aposta, requestId,
    }, testUser);
    assert.equal(response.status, 400, 'deveria rejeitar aposta ' + JSON.stringify(aposta));
  }

  const missingRequestId = await post('/cassino/cara-ou-coroa', {
    idGrupo, escolha: 0, aposta: 10,
  }, testUser);
  assert.equal(missingRequestId.status, 400);
  assert.deepEqual(JogoRequest.schema.path('jogo').enumValues, ['slots', 'corrida', 'coinflip']);
  assert.equal(databaseLookups, 0, 'entradas inválidas não devem consultar nem alterar carteiras');
});

test('Cara ou Coroa repete uma rodada concluída sem cobrar duas vezes', async () => {
  const anterior = JogoRequest.findOne;
  const testUser = '5511777777777@s.whatsapp.net';
  const requestId = '123e4567-e89b-42d3-a456-426614174000';
  const resultadoSalvo = {
    escolhaIdx: 0,
    resultadoIdx: 1,
    escolha: 'cara',
    resultado: 'coroa',
    ganhou: false,
    aposta: 50,
    premio: 0,
    lucroLiq: -50,
    saldoFinal: 70,
  };
  const registro = {
    idWhatsApp: testUser,
    requestId,
    jogo: 'coinflip',
    idGrupo,
    aposta: 50,
    escolha: 0,
    status: 'completed',
    httpStatus: 200,
    response: resultadoSalvo,
  };

  JogoRequest.findOne = () => ({ async lean() { return registro; } });
  try {
    const response = await post('/cassino/cara-ou-coroa', {
      idGrupo, escolha: 0, aposta: 50, requestId,
    }, testUser);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), resultadoSalvo);

    const mismatch = await post('/cassino/cara-ou-coroa', {
      idGrupo, escolha: 1, aposta: 50, requestId,
    }, testUser);
    assert.equal(mismatch.status, 409);
    assert.equal(databaseLookups, 0, 'repetições não devem consultar carteiras nem debitar saldo');
  } finally {
    JogoRequest.findOne = anterior;
  }
});

test('Cara ou Coroa sorteia as duas faces no servidor e paga apenas quando a escolha coincide', async () => {
  const originals = {
    randomInt: crypto.randomInt,
    carteiraFind: CarteiraGrupo.find,
    carteiraFindOneAndUpdate: CarteiraGrupo.findOneAndUpdate,
    carteiraUpdateMany: CarteiraGrupo.updateMany,
    lidFind: LidMapping.find,
    requestFindOne: JogoRequest.findOne,
    requestCreate: JogoRequest.create,
    requestUpdateOne: JogoRequest.updateOne,
  };
  let saldo = 1000;
  const resultadosForcados = [0, 1];
  let ultimaRodada = null;

  crypto.randomInt = max => {
    assert.equal(max, 2, 'o sorteio deve ter exatamente duas faces');
    const resultado = resultadosForcados.shift();
    assert.notEqual(resultado, undefined, 'a rota não deve solicitar sorteios extras');
    return resultado;
  };

  LidMapping.find = () => ({
    select() { return this; },
    async lean() { return []; },
  });
  CarteiraGrupo.find = () => ({
    sort() { return this; },
    async lean() {
      return [{ idWhatsApp, idGrupo, gold: saldo, xp: 1, _id: 'wallet-test' }];
    },
  });
  CarteiraGrupo.findOneAndUpdate = async (query, update) => {
    const delta = Number(update?.$inc?.gold || 0);
    if (delta < 0 && saldo < Math.abs(delta)) return null;
    saldo += delta;
    return { idWhatsApp, idGrupo, gold: saldo, _id: 'wallet-test' };
  };
  CarteiraGrupo.updateMany = async (query, update) => {
    saldo += Number(update?.$inc?.gold || 0);
    return { matchedCount: 1, modifiedCount: 1 };
  };
  JogoRequest.findOne = () => ({ async lean() { return null; } });
  JogoRequest.create = async document => {
    ultimaRodada = { ...document };
    return ultimaRodada;
  };
  JogoRequest.updateOne = async (query, update) => {
    ultimaRodada = { ...ultimaRodada, ...update.$set };
    return { matchedCount: 1, modifiedCount: 1 };
  };

  try {
    const requestCara = '123e4567-e89b-42d3-a456-426614174101';
    const caraResponse = await post('/cassino/cara-ou-coroa', {
      idGrupo, escolha: 0, aposta: 10, requestId: requestCara,
    });
    assert.equal(caraResponse.status, 200);
    const cara = await caraResponse.json();
    assert.equal(cara.resultadoIdx, 0);
    assert.equal(cara.resultado, 'cara');
    assert.equal(cara.ganhou, true);
    assert.equal(cara.premio, 20);

    const requestCoroa = '123e4567-e89b-42d3-a456-426614174102';
    const coroaResponse = await post('/cassino/cara-ou-coroa', {
      idGrupo, escolha: 0, aposta: 10, requestId: requestCoroa,
    });
    assert.equal(coroaResponse.status, 200);
    const coroa = await coroaResponse.json();
    assert.equal(coroa.resultadoIdx, 1);
    assert.equal(coroa.resultado, 'coroa');
    assert.equal(coroa.ganhou, false);
    assert.equal(coroa.premio, 0);
    assert.equal(cara.saldoFinal - coroa.saldoFinal, 10);
    assert.deepEqual(resultadosForcados, []);
  } finally {
    crypto.randomInt = originals.randomInt;
    CarteiraGrupo.find = originals.carteiraFind;
    CarteiraGrupo.findOneAndUpdate = originals.carteiraFindOneAndUpdate;
    CarteiraGrupo.updateMany = originals.carteiraUpdateMany;
    LidMapping.find = originals.lidFind;
    JogoRequest.findOne = originals.requestFindOne;
    JogoRequest.create = originals.requestCreate;
    JogoRequest.updateOne = originals.requestUpdateOne;
  }
});

test('corrida rejeita escolhas inválidas e não aceita apostas truncadas', async () => {
  for (const escolha of [-1, 6, 1.5, '1x', '']) {
    const response = await post('/corrida/apostar', { idGrupo, escolha, aposta: 10 });
    assert.equal(response.status, 400, `deveria rejeitar escolha ${JSON.stringify(escolha)}`);
  }
  for (const aposta of [9, 10.5, '10abc']) {
    const response = await post('/corrida/apostar', { idGrupo, escolha: 0, aposta });
    assert.equal(response.status, 400, `deveria rejeitar aposta ${JSON.stringify(aposta)}`);
  }
  assert.equal(databaseLookups, 0, 'inputs inválidos não devem atingir as carteiras ou mexer em saldo');
});

test('apostas válidas exigem um UUID de requisição', async () => {
  const slots = await post('/cassino/slots', { idGrupo, aposta: 10 });
  assert.equal(slots.status, 400);
  const corrida = await post('/corrida/apostar', { idGrupo, escolha: 0, aposta: 10, requestId: 'nao-e-uuid' });
  assert.equal(corrida.status, 400);
  assert.equal(databaseLookups, 0);
});

test('odds da corrida mantêm retorno teórico próximo de 90% para cada animal', async () => {
  const response = await fetch(`${baseUrl}/corrida/bichos`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.bichos.length, 6);
  const totalPeso = data.bichos.reduce((sum, bicho) => sum + bicho.velocidade, 0);
  assert.equal(totalPeso, 37);
  for (const bicho of data.bichos) {
    const retorno = (bicho.velocidade / totalPeso) * bicho.odds;
    assert.ok(Math.abs(retorno - 0.9) < 0.002, `${bicho.nome}: retorno teórico ${(retorno * 100).toFixed(2)}%`);
  }
});

test('consulta o estado da rodada autenticada e não expõe pedidos de outro usuário', async () => {
  const anterior = JogoRequest.findOne;
  const requestId = '123e4567-e89b-42d3-a456-426614174000';
  let queryVista = null;
  JogoRequest.findOne = query => {
    queryVista = query;
    return { async lean() {
      return {
        idWhatsApp,
        requestId,
        jogo: 'slots',
        idGrupo,
        status: 'completed',
        httpStatus: 500,
        response: { error: 'Erro interno.' },
      };
    } };
  };
  try {
    const token = jwt.sign({ idWhatsApp, tokenVersion: 0, tokenType: 'profile' }, process.env.JWT_SECRET, { expiresIn: '1m' });
    const response = await fetch(`${baseUrl}/games/request/${requestId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.status, 'completed');
    assert.equal(data.httpStatus, 500);
    assert.deepEqual(queryVista, { idWhatsApp, requestId });

    const invalid = await fetch(`${baseUrl}/games/request/not-a-uuid`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(invalid.status, 400);
    const invalidGroup = await fetch(`${baseUrl}/games/wallet/not-a-group`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(invalidGroup.status, 400);
    assert.equal(databaseLookups, 0);
  } finally {
    JogoRequest.findOne = anterior;
  }
});

test('repetir a mesma rodada devolve o resultado salvo sem consultar carteiras', async () => {
  const anterior = JogoRequest.findOne;
  const requestId = '123e4567-e89b-42d3-a456-426614174000';
  const resultadoSalvo = {
    resultado: ['🍒', '🍒', '🍒'], tipo: 'tres_iguais', mult: 4,
    premio: 40, lucroLiq: 30, aposta: 10, saldoFinal: 120,
  };
  const registro = {
    idWhatsApp, requestId, jogo: 'slots', idGrupo, aposta: 10, escolha: null,
    status: 'completed', httpStatus: 200, response: resultadoSalvo,
  };
  JogoRequest.findOne = () => ({ async lean() { return registro; } });
  try {
    const response = await post('/cassino/slots', { idGrupo, aposta: 10, requestId });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), resultadoSalvo);
    const mismatch = await post('/cassino/slots', { idGrupo, aposta: 20, requestId });
    assert.equal(mismatch.status, 409);
    assert.equal(databaseLookups, 0, 'replays não devem consultar carteiras nem debitar saldo');
  } finally {
    JogoRequest.findOne = anterior;
  }
});
