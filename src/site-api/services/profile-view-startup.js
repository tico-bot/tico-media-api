'use strict';

const Usuario = require('../models/Usuario');
const ProfileView = require('../models/ProfileView');
const { PROFILE_VIEW_RETENTION_SECONDS } = require('../config/profile-views');

const PROFILE_VIEW_HISTORY_MIGRATION = 'profile_view_history_default_enabled_v1';

async function ensureProfileViewIndexes({ collection = ProfileView.collection } = {}) {
  let indexes = [];
  try {
    indexes = await collection.indexes();
  } catch (error) {
    if (error.code !== 26 && error.codeName !== 'NamespaceNotFound') throw error;
  }

  const ttlIndex = indexes.find(index => {
    const keys = Object.keys(index.key || {});
    return keys.length === 1 && index.key.viewedAt === 1;
  });
  if (ttlIndex && Number(ttlIndex.expireAfterSeconds) !== PROFILE_VIEW_RETENTION_SECONDS) {
    await collection.dropIndex(ttlIndex.name);
  }

  await collection.createIndex(
    { profileId: 1, viewerProfileId: 1 },
    { unique: true, name: 'profileId_1_viewerProfileId_1' },
  );
  await collection.createIndex(
    { viewedAt: 1 },
    { expireAfterSeconds: PROFILE_VIEW_RETENTION_SECONDS, name: 'viewedAt_1' },
  );
  await collection.createIndex(
    { profileId: 1, viewedAt: -1 },
    { name: 'profileId_1_viewedAt_-1' },
  );

  return { retentionSeconds: PROFILE_VIEW_RETENTION_SECONDS };
}

async function migrateProfileViewHistoryDefault({
  database = ProfileView.db.db,
  userModel = Usuario,
} = {}) {
  if (!database) throw new Error('MongoDB ainda não está conectado para a migração do histórico de perfil.');

  const migrations = database.collection('tico_site_migrations');
  const completed = await migrations.findOne({
    _id: PROFILE_VIEW_HISTORY_MIGRATION,
    status: 'completed',
  });
  if (completed) return { applied: false, modifiedCount: 0 };

  const result = await userModel.updateMany(
    { profileViewHistoryEnabled: { $ne: true } },
    { $set: { profileViewHistoryEnabled: true } },
  );
  const modifiedCount = Number(result.modifiedCount ?? result.nModified ?? 0);
  await migrations.updateOne(
    { _id: PROFILE_VIEW_HISTORY_MIGRATION },
    { $set: { status: 'completed', appliedAt: new Date(), modifiedCount } },
    { upsert: true },
  );
  return { applied: true, modifiedCount };
}

module.exports = {
  ensureProfileViewIndexes,
  migrateProfileViewHistoryDefault,
};
