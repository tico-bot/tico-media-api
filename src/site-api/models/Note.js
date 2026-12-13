'use strict';

const mongoose = require('mongoose');

const noteSchema = new mongoose.Schema({
  ownerId: { type: String, required: true, trim: true, lowercase: true },
  text: { type: String, required: true, trim: true, maxlength: 60 },
  // Todas as Notas são publicadas aos seguidores; Close Friends será uma audiência futura.
  visibility: { type: String, enum: ['followers', 'mutuals'], default: 'followers', required: true },
  mentionedUserIds: { type: [String], default: [] },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

noteSchema.index({ ownerId: 1 }, { unique: true });
noteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
noteSchema.index({ ownerId: 1, expiresAt: 1 });
noteSchema.index({ mentionedUserIds: 1, expiresAt: 1 });

module.exports = mongoose.models.Note || mongoose.model('Note', noteSchema);
