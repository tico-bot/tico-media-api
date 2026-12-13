'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createApp } = require('../src/app');

const SECRET = 'tico-media-api-profile-views-test-secret-32-characters';
const ORIGIN = 'https://tico-bot.github.io';
const OWNER_JID = '5511999999000@s.whatsapp.net';
const VISITOR_JID = '5511999999001@s.whatsapp.net';
const OWNER_UID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const VISITOR_UID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const BLOCKED_UID = 'cccccccccccccccccccccccc';
const OPTED_OUT_UID = 'dddddddddddddddddddddddd';

function matchesValue(value, condition) {
  if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date)) {
    if ('$in' in condition && !condition.$in.includes(value)) return false;
    if ('$ne' in condition && value === condition.$ne) return false;
    if ('$gte' in condition && !(value >= condition.$gte)) return false;
    if ('$lte' in condition && !(value <= condition.$lte)) return false;
    return true;
  }
  return value === condition;
}

function matches(document, query = {}) {
  return Object.entries(query).every(([key, condition]) => {
    if (key === '$or') return condition.some(clause => matches(document, clause));
    return matchesValue(document[key], condition);
  });
}

function createCursor(source, query) {
  let sortSpec = null;
  let skipCount = 0;
  let limitCount = Infinity;
  return {
    project() { return this; },
    sort(spec) { sortSpec = spec; return this; },
    skip(value) { skipCount = value; return this; },
    limit(value) { limitCount = value; return this; },
    async toArray() {
      let rows = source.filter(row => matches(row, query));
      if (sortSpec) {
        const [[field, direction]] = Object.entries(sortSpec);
        rows = rows.slice().sort((a, b) => (
          (new Date(a[field]).getTime() - new Date(b[field]).getTime()) * direction
        ));
      }
      return rows.slice(skipCount, skipCount + limitCount).map(row => ({ ...row }));
    },
  };
}

function createHarness({ ownerEnabled = true, visitorEnabled = true, blocked = false, blockVisitor = false } = {}) {
  const users = [
    {
      idWhatsApp: OWNER_JID,
      uid: OWNER_UID,
      username: 'owner',
      passwordHash: 'owner-hash',
      tokenVersion: 3,
      profileViewHistoryEnabled: ownerEnabled,
      profilePrivate: false,
    },
    {
      idWhatsApp: VISITOR_JID,
      uid: VISITOR_UID,
      username: 'visitor',
      displayName: 'Visitante de teste',
      passwordHash: 'visitor-hash',
      tokenVersion: 1,
      profileViewHistoryEnabled: visitorEnabled,
      profilePrivate: false,
      avatarUpdatedAt: new Date('2026-12-11T12:00:00.000Z'),
    },
    {
      idWhatsApp: '5511999999002@s.whatsapp.net',
      uid: BLOCKED_UID,
      username: 'blocked',
      displayName: 'Pessoa bloqueada',
      passwordHash: 'blocked-hash',
      tokenVersion: 1,
      profileViewHistoryEnabled: true,
    },
    {
      idWhatsApp: '5511999999003@s.whatsapp.net',
      uid: OPTED_OUT_UID,
      username: 'optedout',
      displayName: 'Pessoa sem adesão',
      passwordHash: 'optedout-hash',
      tokenVersion: 1,
      profileViewHistoryEnabled: false,
    },
  ];

  const views = [
    { profileId: OWNER_UID, viewerProfileId: VISITOR_UID, viewedAt: new Date() },
    { profileId: OWNER_UID, viewerProfileId: BLOCKED_UID, viewedAt: new Date(Date.now() - 1000) },
    { profileId: OWNER_UID, viewerProfileId: OPTED_OUT_UID, viewedAt: new Date(Date.now() - 2000) },
  ];
  const blocks = [
    ...(blocked ? [{ blockerId: OWNER_JID, blockedId: '5511999999002@s.whatsapp.net' }] : []),
    ...(blockVisitor ? [{ blockerId: OWNER_JID, blockedId: VISITOR_JID }] : []),
  ];
  const follows = [];
  const lidMappings = [];

  const usersCollection = {
    async findOne(query) {
      return users.find(user => matches(user, query)) || null;
    },
    find(query) { return createCursor(users, query); },
    async updateMany(query, update) {
      let matchedCount = 0;
      for (const user of users) {
        if (!matches(user, query)) continue;
        matchedCount += 1;
        Object.assign(user, update.$set || {});
      }
      return { matchedCount, modifiedCount: matchedCount };
    },
  };

  const profileViewsCollection = {
    find(query) { return createCursor(views, query); },
    async updateOne(filter, update, options = {}) {
      let existing = views.find(row => matches(row, filter));
      if (!existing && options.upsert) {
        existing = { ...filter };
        views.push(existing);
      }
      if (existing) Object.assign(existing, update.$set || {});
      return { matchedCount: existing ? 1 : 0, upsertedCount: existing ? 1 : 0 };
    },
    async deleteMany(query) {
      const before = views.length;
      for (let index = views.length - 1; index >= 0; index -= 1) {
        if (matches(views[index], query)) views.splice(index, 1);
      }
      return { deletedCount: before - views.length };
    },
  };

  const userBlocksCollection = {
    find(query) { return createCursor(blocks, query); },
  };
  const followsCollection = {
    async findOne(query) { return follows.find(row => matches(row, query)) || null; },
  };
  const lidMappingsCollection = {
    find(query) { return createCursor(lidMappings, query); },
  };

  const avatarStore = {
    async get() { return null; },
    async save() {},
    async remove() {},
  };

  const app = createApp({
    usersCollection,
    avatarStore,
    profileViewsCollections: {
      profileViewsCollection,
      userBlocksCollection,
      followsCollection,
      lidMappingsCollection,
    },
    config: { jwtSecret: SECRET, corsOrigins: [ORIGIN] },
  });

  return {
    app,
    users,
    views,
    follows,
    blocks,
    token: (idWhatsApp = OWNER_JID, tokenVersion = 3, tokenType) => jwt.sign({
      idWhatsApp,
      tokenVersion,
      ...(tokenType ? { tokenType } : {}),
    }, SECRET, { expiresIn: '5m' }),
  };
}

async function withServer(harness, run) {
  const server = await new Promise((resolve, reject) => {
    const instance = harness.app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  try {
    await run('http://127.0.0.1:' + server.address().port);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('histórico lista somente visitantes elegíveis e não expõe telefone ou JID', async () => {
  const harness = createHarness({ blocked: true });
  await withServer(harness, async base => {
    const response = await fetch(base + '/api/user/profile-views', {
      headers: { Origin: ORIGIN, Authorization: 'Bearer ' + harness.token() },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
    const result = await response.json();
    assert.equal(result.enabled, true);
    assert.equal(result.retentionDays, 10);
    assert.equal(result.visitors.length, 1);
    assert.equal(result.visitors[0].profileId, VISITOR_UID);
    assert.equal(result.visitors[0].username, 'visitor');
    assert.equal(result.visitors[0].name, 'Visitante de teste');
    assert.equal(Object.hasOwn(result.visitors[0], 'telefone'), false);
    assert.equal(Object.hasOwn(result.visitors[0], 'idWhatsApp'), false);
  });
});

test('histórico respeita a opção desativada e bloqueios entre as contas', async () => {
  const disabledHarness = createHarness({ ownerEnabled: false });
  await withServer(disabledHarness, async base => {
    const response = await fetch(base + '/api/user/profile-views', {
      headers: { Authorization: 'Bearer ' + disabledHarness.token() },
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.enabled, false);
    assert.deepEqual(result.visitors, []);
  });

  const blockedHarness = createHarness({ blocked: true, blockVisitor: true });
  await withServer(blockedHarness, async base => {
    const response = await fetch(base + '/api/user/profile-views', {
      headers: { Authorization: 'Bearer ' + blockedHarness.token() },
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(result.visitors, []);
  });
});

test('desativar o histórico apaga registros associados à conta', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    const response = await fetch(base + '/api/user/profile-views/privacy', {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer ' + harness.token(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ profileViewHistoryEnabled: false }),
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.profileViewHistoryEnabled, false);
    assert.equal(result.clearedHistory, true);
    assert.equal(result.deletedCount, 3);
    assert.equal(harness.users.find(user => user.uid === OWNER_UID).profileViewHistoryEnabled, false);
    assert.equal(harness.views.length, 0);
  });
});

test('registrar visita exige adesão dos dois perfis, segue privacidade e aceita seguidores aprovados', async () => {
  const harness = createHarness();
  const privateTarget = harness.users.find(user => user.uid === VISITOR_UID);

  await withServer(harness, async base => {
    privateTarget.profileViewHistoryEnabled = false;
    const optedOut = await fetch(base + '/api/user/profile/visitor/view', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + harness.token() },
    });
    assert.equal((await optedOut.json()).recorded, false);
    assert.equal(harness.views.length, 3);

    privateTarget.profileViewHistoryEnabled = true;
    privateTarget.profilePrivate = true;
    const privateWithoutApproval = await fetch(base + '/api/user/profile/visitor/view', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + harness.token() },
    });
    assert.equal((await privateWithoutApproval.json()).recorded, false);
    assert.equal(harness.views.length, 3);

    harness.follows.push({
      followerId: OWNER_JID,
      followingId: VISITOR_JID,
      status: 'accepted',
    });
    const approved = await fetch(base + '/api/user/profile/visitor/view', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + harness.token() },
    });
    assert.equal(approved.status, 200);
    assert.equal((await approved.json()).recorded, true);
    assert.equal(harness.views.length, 4);
  });
});

test('token de link mágico não pode consultar o histórico social', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    const response = await fetch(base + '/api/user/profile-views', {
      headers: { Authorization: 'Bearer ' + harness.token(OWNER_JID, 3, 'profile') },
    });
    assert.equal(response.status, 403);
  });
});
