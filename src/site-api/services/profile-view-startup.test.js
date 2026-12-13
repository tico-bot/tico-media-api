'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ensureProfileViewIndexes,
  migrateProfileViewHistoryDefault,
} = require('./profile-view-startup');
const { PROFILE_VIEW_RETENTION_SECONDS } = require('../config/profile-views');

test('updates the MongoDB TTL index to exactly ten days and preserves required indexes', async () => {
  const dropped = [];
  const created = [];
  const collection = {
    async indexes() {
      return [
        { name: 'viewedAt_1', key: { viewedAt: 1 }, expireAfterSeconds: 7 * 24 * 60 * 60 },
      ];
    },
    async dropIndex(name) { dropped.push(name); },
    async createIndex(keys, options) {
      created.push({ keys, options });
      return options.name;
    },
  };

  const result = await ensureProfileViewIndexes({ collection });
  assert.deepEqual(dropped, ['viewedAt_1']);
  assert.equal(result.retentionSeconds, 10 * 24 * 60 * 60);
  assert.equal(PROFILE_VIEW_RETENTION_SECONDS, 10 * 24 * 60 * 60);
  assert.equal(created.length, 3);
  const ttl = created.find(index => index.keys.viewedAt === 1);
  assert.equal(ttl.options.expireAfterSeconds, 10 * 24 * 60 * 60);
});

test('one-time migration activates history for existing accounts and does not override future choices', async () => {
  let migrationCompleted = false;
  let updates = 0;
  const migrations = {
    async findOne() {
      return migrationCompleted ? { status: 'completed' } : null;
    },
    async updateOne(filter, update, options) {
      assert.equal(filter._id, 'profile_view_history_default_enabled_v1');
      assert.equal(update.$set.status, 'completed');
      assert.equal(options.upsert, true);
      migrationCompleted = true;
    },
  };
  const database = { collection(name) {
    assert.equal(name, 'tico_site_migrations');
    return migrations;
  } };
  const userModel = {
    async updateMany(filter, update) {
      updates += 1;
      assert.deepEqual(filter, { profileViewHistoryEnabled: { $ne: true } });
      assert.deepEqual(update, { $set: { profileViewHistoryEnabled: true } });
      return { modifiedCount: 4 };
    },
  };

  const first = await migrateProfileViewHistoryDefault({ database, userModel });
  assert.deepEqual(first, { applied: true, modifiedCount: 4 });
  const second = await migrateProfileViewHistoryDefault({ database, userModel });
  assert.deepEqual(second, { applied: false, modifiedCount: 0 });
  assert.equal(updates, 1);
});
