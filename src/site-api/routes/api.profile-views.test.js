'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = 'profile-view-history-test-secret';
process.env.ADMIN_KEY = 'profile-view-admin-key';
process.env.CONTAS_KEY = 'profile-view-contas-key';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../models/Usuario');
const Follow = require('../models/Follow');
const UserBlock = require('../models/UserBlock');
const LidMapping = require('../models/LidMapping');
const ProfileView = require('../models/ProfileView');
const apiRouter = require('./api');

const ownerId = '5511999999901@s.whatsapp.net';
const visitorId = '5511999999902@s.whatsapp.net';
const ownerUid = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const visitorUid = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const owner = {
  idWhatsApp: ownerId, uid: ownerUid, username: 'owner', displayName: 'Dona do Perfil',
  passwordHash: 'hash', tokenVersion: 0, profileViewHistoryEnabled: true, profilePrivate: false,
};
const visitor = {
  idWhatsApp: visitorId, uid: visitorUid, username: 'visitor', displayName: 'Visitante Teste',
  passwordHash: 'hash', tokenVersion: 0, profileViewHistoryEnabled: true, profilePrivate: false,
};

let users;
let visits;
let follows;
let blocks;
let server;
let baseUrl;

const originals = {
  usuarioFindOne: Usuario.findOne,
  usuarioFind: Usuario.find,
  usuarioUpdateMany: Usuario.updateMany,
  followFindOne: Follow.findOne,
  userBlockFindOne: UserBlock.findOne,
  userBlockFind: UserBlock.find,
  lidMappingFind: LidMapping.find,
  profileViewUpdateOne: ProfileView.updateOne,
  profileViewFind: ProfileView.find,
  profileViewDeleteMany: ProfileView.deleteMany,
};

function query(value) {
  return {
    select() { return this; },
    sort() { return this; },
    limit() { return this; },
    async lean() { return value; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
}

function matches(record, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some(clause => matches(record, clause));
    if (expected && typeof expected === 'object' && '$in' in expected) return expected.$in.includes(record[key]);
    if (expected && typeof expected === 'object' && '$gte' in expected && '$lte' in expected) {
      const value = new Date(record[key]).getTime();
      return value >= expected.$gte.getTime() && value <= expected.$lte.getTime();
    }
    if (Array.isArray(record[key])) return record[key].includes(expected);
    return record[key] === expected;
  });
}

function reset() {
  users = new Map([
    [ownerId, { ...owner }],
    [visitorId, { ...visitor }],
  ]);
  visits = [];
  follows = [];
  blocks = [];
}

Usuario.findOne = filter => {
  let found = null;
  if (typeof filter?.idWhatsApp === 'string') found = users.get(filter.idWhatsApp) || null;
  if (typeof filter?.username === 'string') {
    found = [...users.values()].find(user => user.username === filter.username) || null;
  }
  if (typeof filter?.uid === 'string') {
    found = [...users.values()].find(user => user.uid === filter.uid) || null;
  }
  return query(found ? { ...found } : null);
};

Usuario.find = filter => {
  let result = [...users.values()];
  if (Array.isArray(filter?.idWhatsApp?.$in)) {
    result = result.filter(user => filter.idWhatsApp.$in.includes(user.idWhatsApp));
  }
  if (Array.isArray(filter?.uid?.$in)) {
    result = result.filter(user => filter.uid.$in.includes(user.uid));
  }
  if (filter?.profileViewHistoryEnabled === true) {
    result = result.filter(user => user.profileViewHistoryEnabled === true);
  }
  if (filter?.profileViewHistoryEnabled?.$ne === false) {
    result = result.filter(user => user.profileViewHistoryEnabled !== false);
  }
  return query(result.map(user => ({ ...user })));
};

Usuario.updateMany = async (filter, update) => {
  let matchedCount = 0;
  for (const user of users.values()) {
    if (!matches(user, filter)) continue;
    Object.assign(user, update.$set || {});
    matchedCount += 1;
  }
  return { acknowledged: true, matchedCount, modifiedCount: matchedCount };
};

Follow.findOne = filter => query(follows.find(record => matches(record, filter)) || null);
UserBlock.findOne = filter => query(blocks.find(record => matches(record, filter)) || null);
UserBlock.find = filter => query(blocks.filter(record => matches(record, filter)));

LidMapping.find = () => ({
  select() { return this; },
  async lean() { return []; },
});

ProfileView.updateOne = async (filter, update) => {
  let row = visits.find(item => item.profileId === filter.profileId
    && item.viewerProfileId === filter.viewerProfileId);
  if (!row) {
    row = { ...filter };
    visits.push(row);
  }
  Object.assign(row, update.$set || {});
  return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
};

ProfileView.find = filter => {
  let rows = visits.filter(row => matches(row, filter));
  return {
    sort() {
      rows = [...rows].sort((a, b) => new Date(b.viewedAt) - new Date(a.viewedAt));
      return this;
    },
    skip(amount) {
      rows = rows.slice(amount);
      return this;
    },
    limit(amount) {
      rows = rows.slice(0, amount);
      return this;
    },
    async lean() { return rows.map(row => ({ ...row })); },
  };
};

ProfileView.deleteMany = async filter => {
  const before = visits.length;
  visits = visits.filter(row => !matches(row, filter));
  return { deletedCount: before - visits.length };
};

function token(userId) {
  return jwt.sign({ idWhatsApp: userId, tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '2m' });
}

async function call(path, { method = 'GET', body, user } = {}) {
  return fetch(baseUrl + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(user ? { Authorization: 'Bearer ' + token(user) } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test.before(async () => {
  reset();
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
  Usuario.findOne = originals.usuarioFindOne;
  Usuario.find = originals.usuarioFind;
  Usuario.updateMany = originals.usuarioUpdateMany;
  Follow.findOne = originals.followFindOne;
  UserBlock.findOne = originals.userBlockFindOne;
  UserBlock.find = originals.userBlockFind;
  LidMapping.find = originals.lidMappingFind;
  ProfileView.updateOne = originals.profileViewUpdateOne;
  ProfileView.find = originals.profileViewFind;
  ProfileView.deleteMany = originals.profileViewDeleteMany;
  if (server) await new Promise(resolve => server.close(resolve));
});

test('records a profile visit only when both accounts enabled the history', async () => {
  reset();
  users.get(visitorId).profileViewHistoryEnabled = false;
  const hidden = await call('/user/profile/owner/view', { method: 'POST', user: visitorId });
  assert.equal(hidden.status, 200);
  assert.deepEqual(await hidden.json(), { recorded: false });
  assert.equal(visits.length, 0);

  users.get(visitorId).profileViewHistoryEnabled = true;
  const visible = await call('/user/profile/owner/view', { method: 'POST', user: visitorId });
  assert.equal(visible.status, 200);
  assert.deepEqual(await visible.json(), { recorded: true });
  assert.equal(visits.length, 1);
  assert.equal(visits[0].profileId, ownerUid);
  assert.equal(visits[0].viewerProfileId, visitorUid);
});

test('treats accounts without an explicit preference as enabled by default', async () => {
  reset();
  delete users.get(ownerId).profileViewHistoryEnabled;
  delete users.get(visitorId).profileViewHistoryEnabled;
  const response = await call('/user/profile/owner/view', { method: 'POST', user: visitorId });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { recorded: true });
  assert.equal(visits.length, 1);
});

test('does not record private profile visits without an accepted follow or if either account blocks the other', async () => {
  reset();
  users.get(ownerId).profilePrivate = true;
  const privateVisit = await call('/user/profile/owner/view', { method: 'POST', user: visitorId });
  assert.equal((await privateVisit.json()).recorded, false);
  assert.equal(visits.length, 0);

  follows.push({ followerId: visitorId, followingId: ownerId, status: 'accepted' });
  blocks.push({ blockerId: ownerId, blockedId: visitorId });
  const blockedVisit = await call('/user/profile/owner/view', { method: 'POST', user: visitorId });
  assert.equal((await blockedVisit.json()).recorded, false);
  assert.equal(visits.length, 0);
});

test('visitor history is private, contains safe profile fields and only opted-in visitors', async () => {
  reset();
  visits.push({ profileId: ownerUid, viewerProfileId: visitorUid, viewedAt: new Date() });
  const response = await call('/user/profile-views', { user: ownerId });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.enabled, true);
  assert.equal(data.retentionDays, 10);
  assert.equal(data.total, 1);
  assert.equal(data.visitors[0].username, 'visitor');
  assert.equal(data.visitors[0].name, 'Visitante Teste');
  assert.equal(Object.hasOwn(data.visitors[0], 'idWhatsApp'), false);
  assert.equal(Object.hasOwn(data.visitors[0], 'telefone'), false);

  users.get(visitorId).profileViewHistoryEnabled = false;
  const hidden = await call('/user/profile-views', { user: ownerId });
  assert.equal((await hidden.json()).total, 0);

  const unauthorized = await call('/user/profile-views');
  assert.equal(unauthorized.status, 401);
});

test('disabling profile view history erases incoming and outgoing history records', async () => {
  reset();
  visits.push(
    { profileId: ownerUid, viewerProfileId: visitorUid, viewedAt: new Date() },
    { profileId: visitorUid, viewerProfileId: ownerUid, viewedAt: new Date() },
  );
  const response = await call('/user/profile-views/privacy', {
    method: 'PATCH', user: ownerId, body: { profileViewHistoryEnabled: false },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    profileViewHistoryEnabled: false,
    clearedHistory: true,
    deletedCount: 2,
  });
  assert.equal(users.get(ownerId).profileViewHistoryEnabled, false);
  assert.equal(visits.length, 0);
});

test('visitor history uses pages of 50 without losing visitors between pages', async () => {
  reset();
  const now = Date.now();
  for (let index = 0; index < 55; index += 1) {
    const suffix = String(index).padStart(4, '0');
    const id = '55119999' + suffix + '@s.whatsapp.net';
    const uid = (index + 1).toString(16).padStart(24, '0');
    users.set(id, {
      idWhatsApp: id,
      uid,
      username: 'visit' + index,
      displayName: 'Visitante ' + index,
      passwordHash: 'hash',
      tokenVersion: 0,
      profileViewHistoryEnabled: true,
      profilePrivate: false,
    });
    visits.push({
      profileId: ownerUid,
      viewerProfileId: uid,
      viewedAt: new Date(now - index * 1000),
    });
  }

  const firstResponse = await call('/user/profile-views', { user: ownerId });
  assert.equal(firstResponse.status, 200);
  const first = await firstResponse.json();
  assert.equal(first.visitors.length, 50);
  assert.equal(first.hasMore, true);
  assert.equal(first.nextOffset, 50);

  const secondResponse = await call('/user/profile-views?offset=50', { user: ownerId });
  assert.equal(secondResponse.status, 200);
  const second = await secondResponse.json();
  assert.equal(second.visitors.length, 5);
  assert.equal(second.hasMore, false);
  assert.equal(second.nextOffset, null);
  const firstIds = new Set(first.visitors.map(person => person.profileId));
  assert.ok(second.visitors.every(person => !firstIds.has(person.profileId)));
});
