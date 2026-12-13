'use strict';

const mongoose = require('mongoose');
const { PROFILE_VIEW_RETENTION_SECONDS } = require('../config/profile-views');

const profileViewSchema = new mongoose.Schema({
  profileId: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
  },
  viewerProfileId: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
  },
  viewedAt: {
    type: Date,
    required: true,
    default: Date.now,
  },
}, {
  versionKey: false,
  // Os índices são gerenciados pelo serviço de inicialização para atualizar o TTL existente.
  autoIndex: false,
});

profileViewSchema.index(
  { profileId: 1, viewerProfileId: 1 },
  { unique: true },
);
profileViewSchema.index(
  { viewedAt: 1 },
  { expireAfterSeconds: PROFILE_VIEW_RETENTION_SECONDS },
);
profileViewSchema.index({ profileId: 1, viewedAt: -1 });

module.exports = mongoose.models.ProfileView || mongoose.model('ProfileView', profileViewSchema);
