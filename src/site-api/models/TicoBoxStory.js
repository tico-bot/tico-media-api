'use strict';

const mongoose = require('mongoose');

const commentSchema = new mongoose.Schema({
  parentId: { type: String, default: null, maxlength: 24 },
  authorId: { type: String, required: true, trim: true },
  text: { type: String, required: true, maxlength: 60 },
  mentions: { type: [String], default: [] },
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });

const schema = new mongoose.Schema({
  ownerId: { type: String, required: true, trim: true, index: true },
  type: { type: String, enum: ['text', 'photo', 'question'], required: true },
  text: { type: String, default: '', maxlength: 500 },
  caption: { type: String, default: '', maxlength: 220 },
  question: { type: String, default: '', maxlength: 500 },
  answer: { type: String, default: '', maxlength: 700 },
  musicTrackId: { type: String, trim: true, maxlength: 80, default: null },
  musicStartSeconds: { type: Number, min: 0, default: 0 },
  durationSeconds: { type: Number, min: 1, max: 10, default: 10 },
  likes: { type: [String], default: [] },
  views: { type: [String], default: [] },
  comments: { type: [commentSchema], default: [] },
  mediaType: { type: String, enum: ['image/webp'], default: null },
  expiresAt: { type: Date, required: true },
}, { timestamps: true, minimize: true });

schema.index({ ownerId: 1, createdAt: -1 });
schema.index({ ownerId: 1, expiresAt: 1 });
schema.index({ expiresAt: 1 });

module.exports = connection => connection.models.TicoBoxStory
  || connection.model('TicoBoxStory', schema);
