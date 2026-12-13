'use strict';

const mongoose = require('mongoose');

const followSchema = new mongoose.Schema({
  followerId: { type: String, required: true, trim: true, lowercase: true },
  followingId: { type: String, required: true, trim: true, lowercase: true },
  status: { type: String, enum: ['pending', 'accepted'], required: true, default: 'accepted' },
}, { timestamps: true });

followSchema.index({ followerId: 1, followingId: 1 }, { unique: true });
followSchema.index({ followingId: 1, status: 1, createdAt: -1 });
followSchema.index({ followerId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.models.Follow || mongoose.model('Follow', followSchema);
