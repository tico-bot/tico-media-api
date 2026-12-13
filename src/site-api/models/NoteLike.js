'use strict';

const mongoose = require('mongoose');

const noteLikeSchema = new mongoose.Schema({
  noteId: { type: String, required: true, trim: true },
  noteOwnerId: { type: String, required: true, trim: true, lowercase: true },
  userId: { type: String, required: true, trim: true, lowercase: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

noteLikeSchema.index({ noteId: 1, userId: 1 }, { unique: true });
noteLikeSchema.index({ noteId: 1, createdAt: -1 });
noteLikeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.NoteLike || mongoose.model('NoteLike', noteLikeSchema);
