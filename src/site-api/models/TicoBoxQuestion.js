'use strict';

const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  ownerId: { type: String, required: true, trim: true, index: true },
  text: { type: String, required: true, trim: true, maxlength: 500 },
  answer: { type: String, default: '', maxlength: 700 },
  status: { type: String, enum: ['new', 'answered', 'archived'], default: 'new', required: true },
  answeredAt: { type: Date, default: null },
  storyId: { type: mongoose.Schema.Types.ObjectId, default: null },
}, { timestamps: true, minimize: true });

schema.index({ ownerId: 1, createdAt: -1 });
schema.index({ ownerId: 1, status: 1, createdAt: -1 });

module.exports = connection => connection.models.TicoBoxQuestion
  || connection.model('TicoBoxQuestion', schema);
