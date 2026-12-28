'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
process.env.JWT_SECRET = 'economy-proxy-test-secret-with-sufficient-length';
const Usuario = require('../models/Usuario');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const bridge = require('../services/bot-bridge');
const apiRouter = require('./api');
const ADMIN = '5511000000001@s.whatsapp.net';
const TARGET = '5511000000002@s.whatsapp.net';
const GROUP = '120363000000000001@g.us';
const token = jwt.sign({ idWhatsApp: ADMIN, tokenVersion: 0, role: 'admin', tokenType: 'admin-session',
  sessionId: 'economy-proxy-test' }, process.env.JWT_SECRET, { expiresIn: '5m' });
const original = { user: Usuario.findOne, wallet: CarteiraGrupo.updateMany, bridge: bridge.runEconomyCorrection };
let server, base, calls = [];
test.before(async () => {
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => ({ idWhatsApp: ADMIN, role: 'admin', tokenVersion: 0 }) });
  CarteiraGrupo.updateMany = () => assert.fail('legacy API cannot change gold directly');
  bridge.runEconomyCorrection = async request => {
    calls.push(request);
    if (request.payload.operacao === 'dar') {
      throw Object.assign(new Error('Prata nao esta a venda.'), { code: 'BOT_BRIDGE_REMOTE_ERROR', statusCode: 403 });
    }
    return { ok: true, auditoriaId: 'test-audit' };
  };
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
test.after(async () => {
  Usuario.findOne = original.user;
  CarteiraGrupo.updateMany = original.wallet;
  bridge.runEconomyCorrection = original.bridge;
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});
async function call(path, method, body, auth = true) {
  return fetch(base + path, { method, headers: { 'content-type': 'application/json',
    ...(auth ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
}
test('legacy routes cannot be used by unauthenticated caller', async () => {
  const res = await call('/admin/usuario/' + encodeURIComponent(TARGET) + '/gold', 'PATCH', { operacao: 'dar', valor: 1 }, false);
  assert.equal(res.status, 401);
  assert.equal(calls.length, 0);
});
test('direct mint goes through authoritative bot and never local storage; actor and path target cannot be forged', async () => {
  const res = await call('/admin/usuario/' + encodeURIComponent(TARGET) + '/gold', 'PATCH', {
    actorId: TARGET, idWhatsApp: ADMIN, operacao: 'dar', idGrupo: GROUP, valor: 1
  });
  assert.equal(res.status, 403);
  assert.deepEqual(calls.at(-1), { actorId: ADMIN, action: 'remove', payload: {
    actorId: TARGET, idWhatsApp: TARGET, operacao: 'dar', idGrupo: GROUP, valor: 1,
  } });
});
test('all former balances mutations delegate to same bot bridge with authenticated actor', async () => {
  const reason = 'Correcao de saldo por erro de registro';
  const tests = [
    ['/admin/usuario/' + encodeURIComponent(TARGET) + '/gold', 'PATCH', { idGrupo: GROUP, operacao: 'remover', valor: 3, motivo: reason }, 'remove'],
    ['/admin/usuario/' + encodeURIComponent(TARGET) + '/gold/reset', 'DELETE', { motivo: reason }, 'reset-user'],
    ['/admin/grupo/' + encodeURIComponent(GROUP) + '/gold/reset', 'DELETE', { motivo: reason, idGrupo: 'wrong' }, 'reset-group'],
    ['/admin/usuario/gold/reset-grupo', 'POST', { motivo: reason, idWhatsApp: TARGET, idGrupo: GROUP }, 'reset-member'],
    ['/admin/gold/transferir', 'POST', { motivo: reason, idOrigem: TARGET, idDestino: ADMIN, idGrupo: GROUP, valor: 3 }, 'transfer'],
  ];
  for (const [path, method, body, action] of tests) {
    const res = await call(path, method, body);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).auditoriaId, 'test-audit');
    assert.equal(calls.at(-1).actorId, ADMIN);
    assert.equal(calls.at(-1).action, action);
    assert.equal(calls.at(-1).payload.motivo, reason);
    if (action === 'reset-group') assert.equal(calls.at(-1).payload.idGrupo, GROUP);
  }
});
