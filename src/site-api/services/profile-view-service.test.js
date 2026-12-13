'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ProfileView = require('../models/ProfileView');
const service = require('./profile-view-service');

const originals = {
  updateOne: ProfileView.updateOne,
  find: ProfileView.find,
  deleteMany: ProfileView.deleteMany,
};
const owner = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const visitor = 'bbbbbbbbbbbbbbbbbbbbbbbb';
let rows;

function matches(row, filter) {
  if (filter.profileId && row.profileId !== filter.profileId) return false;
  if (filter.viewedAt) {
    const time = new Date(row.viewedAt).getTime();
    if (time < filter.viewedAt.$gte.getTime() || time > filter.viewedAt.$lte.getTime()) return false;
  }
  if (filter.$or) {
    return filter.$or.some(clause => {
      const [field, condition] = Object.entries(clause)[0];
      return condition.$in.includes(row[field]);
    });
  }
  return true;
}

test.beforeEach(() => {
  rows = [];
  ProfileView.updateOne = async (filter, update) => {
    let record = rows.find(row => row.profileId === filter.profileId
      && row.viewerProfileId === filter.viewerProfileId);
    if (!record) {
      record = { ...filter };
      rows.push(record);
    }
    Object.assign(record, update.$set);
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  };
  ProfileView.find = filter => {
    let result = rows.filter(row => matches(row, filter)).map(row => ({ ...row }));
    return {
      sort() {
        result.sort((a, b) => new Date(b.viewedAt) - new Date(a.viewedAt));
        return this;
      },
      skip(amount) {
        result = result.slice(amount);
        return this;
      },
      limit(amount) {
        result = result.slice(0, amount);
        return this;
      },
      async lean() { return result; },
    };
  };
  ProfileView.deleteMany = async filter => {
    const before = rows.length;
    rows = rows.filter(row => !matches(row, filter));
    return { deletedCount: before - rows.length };
  };
});

test.after(() => {
  ProfileView.updateOne = originals.updateOne;
  ProfileView.find = originals.find;
  ProfileView.deleteMany = originals.deleteMany;
});

test('records one latest visit per distinct pair and ignores self-visits', async () => {
  const now = new Date('2026-12-12T12:00:00.000Z');
  assert.deepEqual(await service.recordProfileView({
    profileId: owner, viewerProfileId: owner, viewedAt: now,
  }), { recorded: false, reason: 'self' });
  assert.equal(rows.length, 0);

  await service.recordProfileView({ profileId: owner, viewerProfileId: visitor, viewedAt: now });
  await service.recordProfileView({
    profileId: owner,
    viewerProfileId: visitor,
    viewedAt: new Date(now.getTime() + 1000),
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].viewedAt.getTime(), now.getTime() + 1000);
});

test('filters the last 10 days and returns ordered visitor pages without gaps', async () => {
  const now = new Date('2026-12-12T12:00:00.000Z');
  await service.recordProfileView({
    profileId: owner,
    viewerProfileId: 'ffffffffffffffffffffffff',
    viewedAt: new Date(now.getTime() - service.PROFILE_VIEW_WINDOW_MS - 1),
  });
  for (let index = 0; index < 105; index += 1) {
    const id = (index + 1).toString(16).padStart(24, '0');
    await service.recordProfileView({
      profileId: owner,
      viewerProfileId: id,
      viewedAt: new Date(now.getTime() - index * 1000),
    });
  }

  const first = await service.listProfileViews({ profileId: owner, now, limit: 51, offset: 0 });
  const second = await service.listProfileViews({ profileId: owner, now, limit: 51, offset: 50 });
  const third = await service.listProfileViews({ profileId: owner, now, limit: 51, offset: 100 });

  assert.equal(first.length, 51);
  assert.equal(second.length, 51);
  assert.equal(third.length, 5);
  assert.equal(first[50].viewerProfileId, second[0].viewerProfileId,
    'o registo extra confirma se existe próxima página');
  assert.equal(second[50].viewerProfileId, third[0].viewerProfileId);
  assert.ok(first[0].viewedAt >= first[1].viewedAt);
  assert.ok([...first, ...second, ...third].every(row =>
    row.viewedAt >= new Date(now.getTime() - service.PROFILE_VIEW_WINDOW_MS)
  ));
  assert.ok(![...first, ...second, ...third].some(row => row.viewerProfileId === 'ffffffffffffffffffffffff'));
});

test('clears visit records both as profile owner and as visitor', async () => {
  await service.recordProfileView({ profileId: owner, viewerProfileId: visitor });
  await service.recordProfileView({ profileId: visitor, viewerProfileId: 'cccccccccccccccccccccccc' });
  await service.recordProfileView({ profileId: 'dddddddddddddddddddddddd', viewerProfileId: owner });

  const result = await service.clearProfileViews([owner, 'not-a-profile-id']);
  assert.equal(result.deletedCount, 2);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].profileId, visitor);
});
