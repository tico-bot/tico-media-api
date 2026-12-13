'use strict';

const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  ownerId: { type: String, required: true, trim: true, index: true },
  reporterId: { type: String, trim: true, default: null, index: true },
  targetType: { type: String, enum: ['question', 'story'], default: 'question', index: true },
  questionId: { type: mongoose.Schema.Types.ObjectId, default: null },
  storyId: { type: mongoose.Schema.Types.ObjectId, default: null },
  reason: { type: String, enum: ['harassment', 'hate', 'sexual', 'threat', 'spam', 'other'], required: true },
  details: { type: String, default: '', maxlength: 500 },
  status: { type: String, enum: ['pending', 'reviewed'], default: 'pending' },
}, { timestamps: true });

schema.index({ status: 1, createdAt: -1 });
schema.index({ targetType: 1, status: 1, createdAt: -1 });
schema.index({ reporterId: 1, createdAt: -1 });
schema.index({ ownerId: 1, questionId: 1 });
schema.index({ ownerId: 1, storyId: 1 });

module.exports = connection => connection.models.TicoBoxReport
  || connection.model('TicoBoxReport', schema);
