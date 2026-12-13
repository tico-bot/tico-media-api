'use strict';

const mongoose = require('mongoose');

const userBlockSchema = new mongoose.Schema({
  blockerId: { type: String, required: true, trim: true, lowercase: true },
  blockedId: { type: String, required: true, trim: true, lowercase: true },
}, { timestamps: true });

userBlockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });
userBlockSchema.index({ blockedId: 1, createdAt: -1 });

module.exports = mongoose.models.UserBlock || mongoose.model('UserBlock', userBlockSchema);
