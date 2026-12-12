'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createApp } = require('../src/app');
const { PROFILE_VIEW_RETENTION_SECONDS } = require('../src/routes/profile-views');

const SECRET = 'profile-view-history-test-secret-with-more-than-32-characters';
const OWNER_ID = '5511999999901@s.whatsapp.net';
const VISITOR_ID = '5511999999902@s.whatsapp.net';
const OWNER_UID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const VISITOR_UID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ORIGIN = 'https://tico-bot.github.io';

function createHarness() {
  const users = new Map([
    [OWNER_ID, {
      idWhatsApp: OWNER_ID, uid: OWNER_UID, username: 'owner', displayName: 'Dona do Perfil',
      passwordHash: 'hash', tokenVersion: 0, profileViewHistoryEnabled: true, profilePrivate: false,
    }],
    [VISITOR_ID, {
      idWhatsApp: VISITOR_ID, uid: VISITOR_UID, username: 'visitor', displayName: 'Visitante Teste',
      passwordHash: 'hash', tokenVersion: 0, profileViewHistoryEnabled: true, profilePrivate: false,
    }],
  ]);
  const visits = [];
  const follows = [];
  const blocks = [];
  const identityMappings = [];

  function matches(record, filter) {
    return Object.entries(filter || {}).every(([key, expected]) => {
      if (key === '$or') return expected.some(clause => matches(record, clause));
      if (expected && typeof expected === 'object' && '$in' in expected) return expected.$in.includes(record[key]);
      if (expected && typeof expected === 'object' && '$ne' in expected) return record[key] !== expected.$ne;
      if (expected && typeof expected === 'object' && '$gte' in expected && '$lte' in expected) {
        const timestamp = new Date(record[key]).getTime();
        return timestamp >= expected.$gte.getTime() && timestamp <= expected.$lte.getTime();
      }
      return record[key] === expected;
    });
  }

  function cursor(rows) {
    let result = [...rows];
    return {
      sort(order) {
        const field = Object.keys(order)[0];
        const direction = order[field];
        result.sort((a, b) => (new Date(a[field]).getTime() - new Date(b[field]).getTime()) * direction);
        return this;
      },
      skip(amount) { result = result.slice(amount); return this; },
      limit(amount) { result = result.slice(0, amount); return this; },
      async toArray() { return result.map(row => ({ ...row })); },
    };
  }

  const usersCollection = {
    async findOne(filter) {
      const found = [...users.values()].find(user => matches(user, filter));
      return found ? { ...found } : null;
    },
    find(filter) {
      return cursor([...users.values()].filter(user => matches(user, filter)));
    },
    async updateMany(filter, update) {
      let matchedCount = 0;
      for (const user of users.values()) {
        if (!matches(user, filter)) continue;
        Object.assign(user, update.$set || {});
        matchedCount += 1;
      }
      return { matchedCount, modifiedCount: matchedCount };
    },
  };

  const profileViewsCollection = {
    async updateOne(filter, update) {
      let row = visits.find(item => item.profileId === filter.profileId
        && item.viewerProfileId === filter.viewerProfileId);
      if (!row) { row = { ...filter }; visits.push(row); }
      Object.assign(row, update.$set || {});
      return { matchedCount: 1, modifiedCount: 1 };
    },
    find(filter) { return cursor(visits.filter(row => matches(row, filter))); },
    async deleteMany(filter) {
      const before = visits.length;
      for (let index = visits.length - 1; index >= 0; index -= 1) {
        if (matches(visits[index], filter)) visits.splice(index, 1);
      }
      return { deletedCount: before - visits.length };
    },
  };

  const followsCollection = {
    async findOne(filter) { return follows.find(row => matches(row, filter)) || null; },
  };
  const userBlocksCollection = {
    async findOne(filter) { return blocks.find(row => matches(row, filter)) || null; },
    find(filter) { return cursor(blocks.filter(row => matches(row, filter))); },
  };
  const identityMappingsCollection = {
    find(filter) { return cursor(identityMappings.filter(row => matches(row, filter))); },
  };

  const app = createApp({
    usersCollection,
    avatarStore: { async get() { return null; }, async save() {}, async remove() {} },
    profileViewsCollection,
    followsCollection,
    userBlocksCollection,
    identityMappingsCollection,
    config: { jwtSecret: SECRET, corsOrigins: [ORIGIN] },
  });

  return {
    app, users, visits, follows, blocks,
    token(idWhatsApp, overrides = {}) {
      return jwt.sign({
        idWhatsApp,
        tokenVersion: 0,
        ...overrides,
      }, SECRET, { expiresIn: '5m' });
    },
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

async function call(base, path, { method = 'GET', body, token } = {}) {
  return fetch(base + '/api' + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test('records only mutually enabled visits and ignores self visits', async () => {
  const harness = createHarness();
  await withServer(harness, async base => {
    harness.users.get(VISITOR_ID).profileViewHistoryEnabled = false;
    const hidden = await call(base, '/user/profile/owner/view', {
      method: 'POST', token: harness.token(VISITOR_ID),
    });
    assert.deepEqual(await hidden.json(), { recorded: false });
    assert.equal(harness.visits.length, 0);

    harness.users.get(VISITOR_ID).profileViewHistoryEnabled = true;
    const visible = await call(base, '/user/profile/owner/view', {
      method: 'POST', token: harness.token(VISITOR_ID),
    });
    assert.deepEqual(await visible.json(), { recorded: true });
    assert.equal(harness.visits.length, 1);

    const repeated = await call(base, '/user/profile/owner/view', {
      method: 'POST', token: harness.token(VISITOR_ID),
    });
    assert.deepEqual(await repeated.json(), { recorded: true });
    assert.equal(harness.visits.length, 1);

    const self = await call(base, '/user/profile/owner/view', {
      method: 'POST', token: harness.token(OWNER_ID),
    });
    assert.deepEqual(await self.json(), { recorded: false });
  });
});

test('private profiles require an accepted follow and either-side blocks suppress visits', async () => {
  const harness = createHarness();
  harness.users.get(OWNER_ID).profilePrivate = true;
  await withServer(harness, async base => {
    const withoutFollow = await call(base, '/user/profile/owner/view', {
      method: 'POST', token: harness.token(VISITOR_ID),
    });
    assert.deepEqual(await withoutFollow.json(), { recorded: false });

    harness.follows.push({
      followerId: VISITOR_ID, followingId: OWNER_ID, status: 'accepted',
    });
    harness.blocks.push({ blockerId: OWNER_ID, blockedId: VISITOR_ID });
    const blocked = await call(base, '/user/profile/owner/view', {
      method: 'POST', token: harness.token(VISITOR_ID),
    });
    assert.deepEqual(await blocked.json(), { recorded: false });
    assert.equal(harness.visits.length, 0);
  });
});

test('history is private, omits non-consenting or blocked visitors, and keeps ten days', async () => {
  const harness = createHarness();
  const blockedId = '5511999999903@s.whatsapp.net';
  const blockedUid = 'cccccccccccccccccccccccc';
  harness.users.set(blockedId, {
    idWhatsApp: blockedId, uid: blockedUid, username: 'blocked', displayName: 'Blocked User',
    passwordHash: 'hash', tokenVersion: 0, profileViewHistoryEnabled: true,
  });
  const nonConsentingId = '5511999999904@s.whatsapp.net';
  const nonConsentingUid = 'dddddddddddddddddddddddd';
  harness.users.set(nonConsentingId, {
    idWhatsApp: nonConsentingId, uid: nonConsentingUid, username: 'off', displayName: 'Opted Out',
    passwordHash: 'hash', tokenVersion: 0, profileViewHistoryEnabled: false,
  });
  harness.visits.push(
    { profileId: OWNER_UID, viewerProfileId: VISITOR_UID, viewedAt: new Date() },
    { profileId: OWNER_UID, viewerProfileId: blockedUid, viewedAt: new Date() },
    { profileId: OWNER_UID, viewerProfileId: nonConsentingUid, viewedAt: new Date() },
    { profileId: OWNER_UID, viewerProfileId: blockedUid, viewedAt: new Date(Date.now() - PROFILE_VIEW_RETENTION_SECONDS * 1000 - 1) },
  );
  harness.blocks.push({ blockerId: blockedId, blockedId: OWNER_ID });

  await withServer(harness, async base => {
    const response = await call(base, '/user/profile-views', { token: harness.token(OWNER_ID) });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.retentionDays, 10);
    assert.equal(data.visitors.length, 1);
    assert.equal(data.visitors[0].profileId, VISITOR_UID);
    assert.equal(data.visitors[0].name, 'Visitante Teste');
    assert.equal(Object.hasOwn(data.visitors[0], 'idWhatsApp'), false);
    assert.equal(Object.hasOwn(data.visitors[0], 'telefone'), false);

    const unauthorized = await call(base, '/user/profile-views');
    assert.equal(unauthorized.status, 401);

    const magicLink = await call(base, '/user/profile-views', {
      token: harness.token(OWNER_ID, { tokenType: 'profile' }),
    });
    assert.equal(magicLink.status, 403);
  });
});

test('disabling history clears incoming and outgoing records', async () => {
  const harness = createHarness();
  harness.visits.push(
    { profileId: OWNER_UID, viewerProfileId: VISITOR_UID, viewedAt: new Date() },
    { profileId: VISITOR_UID, viewerProfileId: OWNER_UID, viewedAt: new Date() },
  );
  await withServer(harness, async base => {
    const response = await call(base, '/user/profile-views/privacy', {
      method: 'PATCH',
      token: harness.token(OWNER_ID),
      body: { profileViewHistoryEnabled: false },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      profileViewHistoryEnabled: false,
      clearedHistory: true,
      deletedCount: 2,
    });
    assert.equal(harness.users.get(OWNER_ID).profileViewHistoryEnabled, false);
    assert.equal(harness.visits.length, 0);
  });
});

test('history pagination returns pages of fifty without gaps', async () => {
  const harness = createHarness();
  const now = Date.now();
  for (let index = 0; index < 55; index += 1) {
    const userId = '5511999' + String(index).padStart(6, '0') + '@s.whatsapp.net';
    const uid = (index + 1).toString(16).padStart(24, '0');
    harness.users.set(userId, {
      idWhatsApp: userId, uid, username: 'visit' + index, displayName: 'Visitante ' + index,
      passwordHash: 'hash', tokenVersion: 0, profileViewHistoryEnabled: true,
    });
    harness.visits.push({
      profileId: OWNER_UID,
      viewerProfileId: uid,
      viewedAt: new Date(now - index * 1000),
    });
  }

  await withServer(harness, async base => {
    const firstResponse = await call(base, '/user/profile-views', { token: harness.token(OWNER_ID) });
    const first = await firstResponse.json();
    assert.equal(first.visitors.length, 50);
    assert.equal(first.hasMore, true);
    assert.equal(first.nextOffset, 50);

    const secondResponse = await call(base, '/user/profile-views?offset=50', { token: harness.token(OWNER_ID) });
    const second = await secondResponse.json();
    assert.equal(second.visitors.length, 5);
    assert.equal(second.hasMore, false);
    assert.equal(second.nextOffset, null);
    const ids = new Set(first.visitors.map(person => person.profileId));
    assert.ok(second.visitors.every(person => !ids.has(person.profileId)));
  });
});
