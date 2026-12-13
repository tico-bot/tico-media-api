'use strict';

const ProfileView = require('../models/ProfileView');
const { PROFILE_VIEW_WINDOW_MS } = require('../config/profile-views');

const PROFILE_VIEW_LIMIT = 50;

function validProfileId(value) {
  return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
}

async function recordProfileView({ profileId, viewerProfileId, viewedAt = new Date() } = {}) {
  if (!validProfileId(profileId) || !validProfileId(viewerProfileId)) {
    throw new TypeError('Identificador de perfil inválido.');
  }
  if (profileId.toLowerCase() === viewerProfileId.toLowerCase()) {
    return { recorded: false, reason: 'self' };
  }

  await ProfileView.updateOne(
    {
      profileId: profileId.toLowerCase(),
      viewerProfileId: viewerProfileId.toLowerCase(),
    },
    { $set: { viewedAt } },
    { upsert: true, runValidators: true },
  );
  return { recorded: true };
}

async function listProfileViews({
  profileId,
  now = new Date(),
  limit = PROFILE_VIEW_LIMIT + 1,
  offset = 0,
} = {}) {
  if (!validProfileId(profileId)) throw new TypeError('Identificador de perfil inválido.');
  const cutoff = new Date(now.getTime() - PROFILE_VIEW_WINDOW_MS);
  const pageSize = Math.min(PROFILE_VIEW_LIMIT + 1, Math.max(1, Number(limit) || PROFILE_VIEW_LIMIT + 1));
  const pageOffset = Math.min(100000, Math.max(0, Number.isSafeInteger(Number(offset)) ? Number(offset) : 0));
  return ProfileView.find({
    profileId: profileId.toLowerCase(),
    viewedAt: { $gte: cutoff, $lte: now },
  })
    .sort({ viewedAt: -1 })
    .skip(pageOffset)
    .limit(pageSize)
    .lean();
}

async function clearProfileViews(profileIds = []) {
  const ids = [...new Set(
    (Array.isArray(profileIds) ? profileIds : [profileIds])
      .filter(validProfileId)
      .map(value => value.toLowerCase()),
  )];
  if (!ids.length) return { deletedCount: 0 };
  return ProfileView.deleteMany({
    $or: [
      { profileId: { $in: ids } },
      { viewerProfileId: { $in: ids } },
    ],
  });
}

module.exports = {
  PROFILE_VIEW_WINDOW_MS,
  PROFILE_VIEW_LIMIT,
  validProfileId,
  recordProfileView,
  listProfileViews,
  clearProfileViews,
};
