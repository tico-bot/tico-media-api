'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'auth-api-test-secret-with-sufficient-length-2026';
process.env.ADMIN_KEY = 'legacy-admin-test-key-never-use-in-prod';
process.env.CONTAS_KEY = 'accounts-test-key-never-use-in-prod';
process.env.ADMIN_BOOTSTRAP_EMAIL = 'demo@example.com';
process.env.ADMIN_BOOTSTRAP_PHONE = '5511999999999';
process.env.OTP_SECRET = 'otp-test-secret-with-sufficient-length';

const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Usuario = require('../models/Usuario');
const LidMapping = require('../models/LidMapping');
const OtpCadastro = require('../models/OtpCadastro');
const { hashOtpCode } = require('../utils/otp');
const apiRouter = require('./api');

const loginJid = '5511999999999@s.whatsapp.net';
const signupJid = '351912345678@s.whatsapp.net';
const legacyLidJid = '1234567890@lid';
let activeLidMapping = null;
const loginPassword = 'correct-horse-battery-9';
const loginUser = {
  idWhatsApp: loginJid,
  username: 'demo_user',
  email: 'demo@example.com',
  telefone: '5511999999999',
  passwordHash: bcrypt.hashSync(loginPassword, 4),
  role: 'user',
  tokenVersion: 0,
};
const signupUserOriginal = {
  idWhatsApp: signupJid,
  nome: 'Novo membro',
  telefone: '351912345678',
  tokenVersion: 0,
};
let users;
let otpRecord;
let server;
let baseUrl;
let listAccountQueries = 0;

const originals = {
  usuarioFindOne: Usuario.findOne,
  usuarioFindOneAndUpdate: Usuario.findOneAndUpdate,
  usuarioExists: Usuario.exists,
  usuarioFind: Usuario.find,
  lidFindOne: LidMapping.findOne,
  lidFind: LidMapping.find,
  otpFindOneAndUpdate: OtpCadastro.findOneAndUpdate,
  otpUpdateOne: OtpCadastro.updateOne,
};

function findUser(query) {
  for (const user of users.values()) {
    if (query?.$or) {
      if (query.$or.some(condition => {
        if (condition.username) return user.username === condition.username;
        if (condition.email) return user.email === condition.email;
        if (condition.telefone?.$in) return condition.telefone.$in.includes(user.telefone);
        if (condition.idWhatsApp?.$in) return condition.idWhatsApp.$in.includes(user.idWhatsApp);
        return false;
      })) return user;
      continue;
    }
    if (query?.email && query.email === user.email) return user;
    const idQuery = query?.idWhatsApp;
    if (typeof idQuery === 'string' && idQuery === user.idWhatsApp) return user;
    if (Array.isArray(idQuery?.$in) && idQuery.$in.includes(user.idWhatsApp)) return user;
  }
  return null;
}

Usuario.findOne = query => ({
  select() { return this; },
  async lean() { const user = findUser(query); return user ? { ...user } : null; },
});
Usuario.exists = async query => {
  const field = Object.keys(query || {})[0];
  return [...users.values()].some(user => field && query[field] === user[field]) ? { _id: 'existing' } : null;
};
Usuario.findOneAndUpdate = (filter, update) => {
  const id = filter?.idWhatsApp;
  let result = null;
  if (typeof id === 'string' && users.has(id)) {
    const current = users.get(id);
    // The registration route's atomic guard requires no existing username/password.
    const hasAccount = !!(current.username && current.passwordHash);
    const isRegistration = !!(update.$set?.username && update.$set?.passwordHash);
    if (!isRegistration || !hasAccount) {
      Object.assign(current, update.$set || {});
      if(update.$push?.legalAcceptances)current.legalAcceptances=[...(current.legalAcceptances||[]),update.$push.legalAcceptances];
      if (update.$inc?.tokenVersion) current.tokenVersion = (current.tokenVersion || 0) + update.$inc.tokenVersion;
      users.set(id, current);
      result = { ...current };
    }
  }
  return {
    select() { return this; },
    async lean() { return result; },
  };
};
Usuario.find = query => {
  if (query?.username?.$exists) listAccountQueries++;
  return {
    select() { return this; },
    sort() { return this; },
    async lean() {
      let result = [...users.values()];
      if (Array.isArray(query?.idWhatsApp?.$in)) {
        result = result.filter(user => query.idWhatsApp.$in.includes(user.idWhatsApp));
      }
      if (query?.username?.$exists) result = result.filter(user => user.username);
      return result.map(user => ({ ...user, createdAt: new Date('2026-01-01T00:00:00Z') }));
    },
  };
};
LidMapping.findOne = query => ({
  select() { return this; },
  async lean() {
    if (!activeLidMapping) return null;
    const pns = query?.pn?.$in;
    if (Array.isArray(pns) && pns.includes(activeLidMapping.pn)) return { ...activeLidMapping };
    if (query?.lid === activeLidMapping.lid) return { ...activeLidMapping };
    return null;
  },
});
LidMapping.find = query => ({
  select() { return this; },
  async lean() {
    if (!activeLidMapping) return [];
    const conditions = Array.isArray(query?.$or) ? query.$or : [query];
    const matches = conditions.some(condition => {
      const pns = condition?.pn?.$in;
      const lids = condition?.lid?.$in;
      return (Array.isArray(pns) && pns.includes(activeLidMapping.pn))
        || (Array.isArray(lids) && lids.includes(activeLidMapping.lid));
    });
    return matches ? [{ ...activeLidMapping }] : [];
  },
});
OtpCadastro.findOneAndUpdate = async (filter, update) => {
  if (!otpRecord || otpRecord.usado || otpRecord.expiresAt <= new Date()
      || otpRecord.tentativas >= 5 || filter.idWhatsApp !== otpRecord.idWhatsApp) return null;
  if (filter.finalidade && filter.finalidade !== otpRecord.finalidade) return null;
  if (filter.codigo && filter.codigo !== otpRecord.codigo) return null;
  if (update.$inc?.tentativas) otpRecord.tentativas += update.$inc.tentativas;
  if (update.$set?.usado === true) otpRecord.usado = true;
  return { ...otpRecord };
};
OtpCadastro.updateOne = async (filter, update) => {
  if (otpRecord && filter._id === otpRecord._id && update.$set?.usado === true) otpRecord.usado = true;
  return { modifiedCount: 1 };
};

function resetOtp(code = '123456', finalidade = 'cadastro') {
  otpRecord = {
    _id: 'otp-signup-1',
    idWhatsApp: signupJid,
    finalidade,
    codigo: hashOtpCode(code),
    usado: false,
    tentativas: 0,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    updatedAt: new Date(),
  };
}

test.before(async () => {
  users = new Map([
    [loginJid, { ...loginUser }],
    [signupJid, { ...signupUserOriginal }],
  ]);
  resetOtp();
  const app = express();
  app.set('trust proxy', 'loopback'); // isolated loopback fixture, not production configuration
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
  Usuario.findOneAndUpdate = originals.usuarioFindOneAndUpdate;
  Usuario.exists = originals.usuarioExists;
  Usuario.find = originals.usuarioFind;
  LidMapping.findOne = originals.lidFindOne;
  LidMapping.find = originals.lidFind;
  OtpCadastro.findOneAndUpdate = originals.otpFindOneAndUpdate;
  OtpCadastro.updateOne = originals.otpUpdateOne;
  if (server) await new Promise(resolve => server.close(resolve));
});

const {RELEASE:legalRelease}=require('../config/tico-legal');
const validLegalAcceptance={version:legalRelease.version,documentSetHash:legalRelease.documentSetHash,termsAccepted:true,privacyAcknowledged:true};
async function post(path, body, headers = {}) {
  if(path==='/auth/cadastrar'&&body&&typeof body==='object'&&!Object.hasOwn(body,'legalAcceptance'))body={...body,legalAcceptance:validLegalAcceptance};
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('login accepts the identifier field sent by the page and username, email, and phone', async () => {
  for (const identifier of ['demo_user', 'demo@example.com', '+55 11 99999-9999']) {
    const response = await post('/auth/login', { identifier, password: loginPassword });
    assert.equal(response.status, 200, `login should accept ${identifier}`);
    const data = await response.json();
    assert.equal(typeof data.jwt, 'string');
    const claims = jwt.verify(data.jwt, process.env.JWT_SECRET);
    assert.equal(claims.idWhatsApp, loginJid);
    assert.equal(claims.exp - claims.iat, 24 * 60 * 60);
    assert.equal(data.adminToken, undefined, 'regular accounts must not receive an administrative session');
  }
});

test('login resolves a formatted international E.164 phone to its exact PN account', async () => {
  const previousUsers = users;
  const internationalJid = '351912345678@s.whatsapp.net';
  const internationalPassword = 'portugal-account-password-987';
  users = new Map([[internationalJid, {
    idWhatsApp: internationalJid,
    username: 'portugal_user',
    email: 'portugal@example.com',
    telefone: '351912345678',
    passwordHash: bcrypt.hashSync(internationalPassword, 4),
    role: 'user',
    tokenVersion: 0,
  }]]);

  try {
    const response = await post('/auth/login', {
      identifier: '+351 912 345 678',
      password: internationalPassword,
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    const claims = jwt.verify(data.jwt, process.env.JWT_SECRET);
    assert.equal(claims.idWhatsApp, internationalJid);
  } finally {
    users = previousUsers;
  }
});

test('login rejects wrong credentials with the same generic response', async () => {
  const wrongPassword = await post('/auth/login', { identifier: 'demo_user', password: 'incorrect-password' });
  assert.equal(wrongPassword.status, 401);
  const wrongUser = await post('/auth/login', { identifier: 'no-such-user', password: 'incorrect-password' });
  assert.equal(wrongUser.status, 401);
  assert.deepEqual(await wrongUser.json(), { error: 'Email, telefone, nome de usuário ou senha incorretos.' });
});

test('login rate-limits repeated failures for the same identifier across requests', async () => {
  const identifier = 'identifier-limit-test-user';
  for (let i = 0; i < 10; i++) {
    const response = await post('/auth/login', { identifier, password: 'wrong-password-here' });
    assert.equal(response.status, 401, `failed attempt ${i + 1} should be evaluated normally`);
  }
  const limited = await post('/auth/login', { identifier, password: 'wrong-password-here' });
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /identificação/);
});

test('signup requires a six-digit OTP and enforces stronger passwords on the server', async () => {
  const base = { idWhatsApp: signupJid, email: 'new-member@example.com', username: 'new_member', password: 'strong-password-123' };
  const noOtp = await post('/auth/cadastrar', base);
  assert.equal(noOtp.status, 400);
  const shortPassword = await post('/auth/cadastrar', { ...base, password: 'short7', codigo: '123456' });
  assert.equal(shortPassword.status, 400);
  const over72Bytes = await post('/auth/cadastrar', { ...base, password: '😀'.repeat(19), codigo: '123456' });
  assert.equal(over72Bytes.status, 400, 'UTF-8 byte length must be capped before bcrypt truncates it');
  assert.equal(otpRecord.usado, false, 'invalid registration fields must not consume the OTP');
});

test('registration without legal acceptance is rejected before OTP consumption', async () => {
  resetOtp('123456');
  const response=await post('/auth/cadastrar',{idWhatsApp:signupJid,email:'new-member@example.com',username:'new_member',password:'strong-password-123',codigo:'123456',legalAcceptance:null},{'X-Forwarded-For':'203.0.113.45'});
  assert.equal(response.status,428);assert.equal(otpRecord.usado,false);
});

test('a recovery OTP cannot be reused to register an account', async () => {
  resetOtp('123456', 'recuperacao');
  const response = await post('/auth/cadastrar', {
    idWhatsApp: signupJid, email: 'new-member@example.com', username: 'new_member',
    password: 'strong-password-123', codigo: '123456',
  });
  assert.equal(response.status, 400);
  assert.equal(otpRecord.usado, false);
  assert.equal(otpRecord.tentativas, 0);
});

test('signup consumes a correct OTP once, hashes the password, and creates the account using an international PN', async () => {
  resetOtp('123456');
  const response = await post('/auth/cadastrar', {
    idWhatsApp: signupJid,
    email: 'new-member@example.com',
    username: 'new_member',
    password: 'strong-password-123',
    codigo: '123456',
  });
  assert.equal(response.status, 200);
  assert.equal(otpRecord.usado, true);
  const created = users.get(signupJid);
  assert.equal(created.username, 'new_member');
  assert.equal(created.email, 'new-member@example.com');
  assert.equal(created.telefone, '351912345678');
  assert.notEqual(created.passwordHash, 'strong-password-123');
  assert.equal(await bcrypt.compare('strong-password-123', created.passwordHash), true);
});

test('a registration OTP cannot reset an existing account password', async () => {
  resetOtp('654321', 'cadastro');
  otpRecord.idWhatsApp = loginJid;
  const response = await post('/auth/recuperar', {
    idWhatsApp: loginJid, codigo: '654321', novaSenha: 'updated-password-987',
  });
  assert.equal(response.status, 400);
  assert.equal(otpRecord.usado, false);
  assert.equal(otpRecord.tentativas, 0);
  assert.equal(users.get(loginJid).tokenVersion, 0);
});

test('recovery uses a recovery-purpose OTP and invalidates previous user sessions', async () => {
  resetOtp('654321', 'recuperacao');
  otpRecord.idWhatsApp = loginJid;
  const oldSession = jwt.sign({ idWhatsApp: loginJid, tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1m' });
  const response = await post('/auth/recuperar', {
    idWhatsApp: loginJid,
    codigo: '654321',
    novaSenha: 'updated-password-987',
  });
  assert.equal(response.status, 200);
  assert.equal(otpRecord.usado, true);
  assert.equal(users.get(loginJid).tokenVersion, 1);
  assert.equal(await bcrypt.compare('updated-password-987', users.get(loginJid).passwordHash), true);
  const stale = await fetch(`${baseUrl}/user/me`, { headers: { Authorization: `Bearer ${oldSession}` } });
  assert.equal(stale.status, 401, 'password recovery must invalidate existing user sessions');
});

test('password-change endpoint accepts only its dedicated OTP and invalidates active sessions', async () => {
  const account = users.get(loginJid);
  account.username = 'demo_user';
  account.passwordHash = bcrypt.hashSync(loginPassword, 4);
  account.tokenVersion = 0;
  resetOtp('777777', 'alteracao_senha');
  otpRecord.idWhatsApp = loginJid;

  const oldSession = jwt.sign({ idWhatsApp: loginJid, tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1m' });
  const response = await post('/auth/alterar-senha-otp', {
    codigo: '777777', novaSenha: 'new-password-safe-789',
  }, { Authorization: `Bearer ${oldSession}` });

  assert.equal(response.status, 200);
  assert.equal(otpRecord.usado, true);
  assert.equal(account.tokenVersion, 1);
  assert.equal(await bcrypt.compare('new-password-safe-789', account.passwordHash), true);
  assert.equal(await bcrypt.compare(loginPassword, account.passwordHash), false);

  const reused = await post('/auth/alterar-senha-otp', {
    codigo: '777777', novaSenha: 'another-password-safe-789',
  }, { Authorization: `Bearer ${oldSession}` });
  assert.equal(reused.status, 401, 'the original session must be invalidated after password change');

  const wrongPurposeSession = jwt.sign({ idWhatsApp: loginJid, tokenVersion: 1 }, process.env.JWT_SECRET, { expiresIn: '1m' });
  resetOtp('888888', 'recuperacao');
  otpRecord.idWhatsApp = loginJid;
  const wrongPurpose = await post('/auth/alterar-senha-otp', {
    codigo: '888888', novaSenha: 'third-password-safe-789',
  }, { Authorization: `Bearer ${wrongPurposeSession}` });
  assert.equal(wrongPurpose.status, 400);
  assert.equal(otpRecord.usado, false, 'recovery OTP must not be consumed by password-change endpoint');
  assert.equal(account.tokenVersion, 1);
});

test('phone lookup prefers an existing LID account over a blank duplicate PN profile', async () => {
  const previousUsers = new Map(users);
  try {
    const lidAccount = {
      ...loginUser,
      idWhatsApp: legacyLidJid,
      username: 'legacy_lid_user',
      passwordHash: bcrypt.hashSync('legacy-password-123', 4),
      tokenVersion: 0,
    };
    const blankPn = {
      ...loginUser,
      idWhatsApp: loginJid,
      username: undefined,
      passwordHash: null,
      tokenVersion: 0,
    };
    users = new Map([[loginJid, blankPn], [legacyLidJid, lidAccount]]);
    activeLidMapping = { lid: legacyLidJid, pn: loginJid };
    resetOtp('654321', 'recuperacao');
    otpRecord.idWhatsApp = legacyLidJid;

    const response = await post('/auth/recuperar', {
      idWhatsApp: loginJid,
      codigo: '654321',
      novaSenha: 'legacy-updated-password-123',
    });
    assert.equal(response.status, 200);
    assert.equal(users.get(legacyLidJid).tokenVersion, 1);
    assert.equal(await bcrypt.compare('legacy-updated-password-123', users.get(legacyLidJid).passwordHash), true);
    assert.equal(users.get(loginJid).username, undefined, 'must not create or modify an unrelated blank PN profile');
    assert.equal(users.get(loginJid).passwordHash, null);
  } finally {
    users = previousUsers;
    activeLidMapping = null;
  }
});

test('admin uses an individual account with persisted admin role and the private accounts endpoint requires a separate scoped token', async () => {
  users.get(loginJid).passwordHash = bcrypt.hashSync(loginPassword, 4);
  const login = await post('/admin/login', { email: loginUser.email, password: loginPassword });
  assert.equal(login.status, 200);
  const { token: adminToken, expiresIn } = await login.json();
  assert.equal(expiresIn, 3600);
  const claims = jwt.verify(adminToken, process.env.JWT_SECRET);
  assert.equal(claims.tokenType, 'admin-session');
  assert.equal(claims.tokenVersion, 2);
  assert.equal(users.get(loginJid).role, 'admin', 'configured email+phone pair must promote only the authenticated account');

  const regularLoginAfterPromotion = await post('/auth/login', { identifier: loginUser.email, password: loginPassword });
  assert.equal(regularLoginAfterPromotion.status, 200);
  const loggedInAdmin = await regularLoginAfterPromotion.json();
  assert.equal(typeof loggedInAdmin.adminToken, 'string', 'admin accounts receive a separate short-lived panel token on normal login');
  assert.equal(jwt.verify(loggedInAdmin.adminToken, process.env.JWT_SECRET).tokenType, 'admin-session');

  const verified = await fetch(`${baseUrl}/admin/verify`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(verified.status, 200);
  const ordinaryAccount = await post('/admin/login', { email: 'new-member@example.com', password: 'strong-password-123' });
  assert.equal(ordinaryAccount.status, 403, 'a regular account must not access admin endpoints');
  const noLegacyKey = await fetch(`${baseUrl}/admin/verify`, { headers: { 'x-admin-key': 'legacy-master-key' } });
  assert.equal(noLegacyKey.status, 401, 'ADMIN_KEY must not authorize admin API calls directly');

  listAccountQueries = 0;
  const noScope = await fetch(`${baseUrl}/admin/contas`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(noScope.status, 401);
  assert.equal(listAccountQueries, 0, 'the accounts query must not run without its second factor');

  const secondFactor = await fetch(`${baseUrl}/admin/verify-contas`, {
    headers: { Authorization: `Bearer ${adminToken}`, 'x-contas-key': process.env.CONTAS_KEY },
  });
  assert.equal(secondFactor.status, 200);
  const scoped = await secondFactor.json();
  assert.equal(scoped.expiresIn, 900);

  const withScope = await fetch(`${baseUrl}/admin/contas`, {
    headers: { Authorization: `Bearer ${adminToken}`, 'x-contas-token': scoped.token },
  });
  assert.equal(withScope.status, 200);
  assert.ok(Array.isArray((await withScope.json()).contas));
  assert.equal(listAccountQueries, 1);

  const secondLogin = await post('/admin/login', { email: loginUser.email, password: loginPassword });
  const { token: otherAdminToken } = await secondLogin.json();
  const crossSession = await fetch(`${baseUrl}/admin/contas`, {
    headers: { Authorization: `Bearer ${otherAdminToken}`, 'x-contas-token': scoped.token },
  });
  assert.equal(crossSession.status, 401, 'accounts token must be bound to the admin session that issued it');
});

test('admin controla separadamente o acesso ao site e o uso do número no bot', async () => {
  const adminLogin = await post('/admin/login', { email: loginUser.email, password: loginPassword });
  assert.equal(adminLogin.status, 200);
  const { token: adminToken } = await adminLogin.json();
  const headers = { Authorization: `Bearer ${adminToken}` };

  const semSegundoFator = await fetch(`${baseUrl}/admin/conta/${encodeURIComponent(signupJid)}/bloqueios`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ botBloqueado: true }),
  });
  assert.equal(semSegundoFator.status, 401, 'alterações de bloqueio também exigem a autorização adicional da seção Contas');

  const secondFactor = await fetch(`${baseUrl}/admin/verify-contas`, {
    headers: { ...headers, 'x-contas-key': process.env.CONTAS_KEY },
  });
  assert.equal(secondFactor.status, 200);
  const { token: contasToken } = await secondFactor.json();
  const headersContas = { ...headers, 'Content-Type': 'application/json', 'x-contas-token': contasToken };
  const url = `${baseUrl}/admin/conta/${encodeURIComponent(signupJid)}/bloqueios`;
  const alterar = (body) => fetch(url, {
    method: 'PATCH',
    headers: headersContas,
    body: JSON.stringify(body),
  });

  const membro = users.get(signupJid);
  assert.equal(membro.username, 'new_member');
  const loginAntes = await post('/auth/login', {
    identifier: 'new_member',
    password: 'strong-password-123',
  });
  assert.equal(loginAntes.status, 200);
  const membroToken = (await loginAntes.json()).jwt;

  const bloqueioBot = await alterar({ botBloqueado: true });
  assert.equal(bloqueioBot.status, 200);
  assert.equal((await bloqueioBot.json()).botBloqueado, true);
  assert.equal(users.get(signupJid).contaBloqueada || false, false);
  assert.equal((await post('/auth/login', {
    identifier: 'new_member',
    password: 'strong-password-123',
  })).status, 200, 'bloquear o bot não deve impedir o login no site');
  assert.equal(typeof membroToken, 'string', 'o login continua disponível quando somente o bot está bloqueado');

  const bloqueioConta = await alterar({ contaBloqueada: true });
  assert.equal(bloqueioConta.status, 200);
  assert.equal((await bloqueioConta.json()).contaBloqueada, true);
  assert.equal(users.get(signupJid).tokenVersion, 1, 'o bloqueio da conta invalida as sessões existentes');
  const sessaoEncerrada = await fetch(`${baseUrl}/user/me`, {
    headers: { Authorization: `Bearer ${membroToken}` },
  });
  assert.equal(sessaoEncerrada.status, 403);
  const loginBloqueado = await post('/auth/login', {
    identifier: 'new_member',
    password: 'strong-password-123',
  });
  assert.equal(loginBloqueado.status, 403);

  const desbloqueioConta = await alterar({ contaBloqueada: false });
  assert.equal(desbloqueioConta.status, 200);
  assert.equal((await desbloqueioConta.json()).botBloqueado, true, 'desbloquear o site não deve liberar o número no bot');
  assert.equal(users.get(signupJid).tokenVersion, 2);
  const loginRestaurado = await post('/auth/login', {
    identifier: 'new_member',
    password: 'strong-password-123',
  });
  assert.equal(loginRestaurado.status, 200);

  const desbloqueioBot = await alterar({ botBloqueado: false });
  assert.equal(desbloqueioBot.status, 200);
  assert.equal((await desbloqueioBot.json()).botBloqueado, false);

  const selfBlock = await fetch(`${baseUrl}/admin/conta/${encodeURIComponent(loginJid)}/bloqueios`, {
    method: 'PATCH',
    headers: headersContas,
    body: JSON.stringify({ contaBloqueada: true }),
  });
  assert.equal(selfBlock.status, 403, 'a seção Contas não pode bloquear a conta administrativa');
});

test('resumo LGPD usa a sessão comum e não retorna credenciais nem dados de outra conta', async () => {
  const own=users.get(loginJid);
  const token=jwt.sign({idWhatsApp:loginJid,tokenVersion:Number(own.tokenVersion||0)},process.env.JWT_SECRET);
  const response=await fetch(baseUrl+'/user/privacy/summary?idWhatsApp='+encodeURIComponent(signupJid),{headers:{Authorization:'Bearer '+token}});
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  const data=await response.json();
  assert.equal(data.scope,'account-summary');
  assert.equal(data.identity.idWhatsApp,loginJid);
  assert.equal(JSON.stringify(data).includes('passwordHash'),false);
  assert.equal(JSON.stringify(data).includes(signupJid),false);
  for (const tokenType of ['profile','admin-session']) {
    const scoped=jwt.sign({idWhatsApp:loginJid,tokenVersion:Number(own.tokenVersion||0),tokenType,sessionId:'fixture'},process.env.JWT_SECRET);
    const rejected=await fetch(baseUrl+'/user/privacy/summary',{headers:{Authorization:'Bearer '+scoped}});
    assert.equal(rejected.status,403);
  }
});
