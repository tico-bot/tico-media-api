'use strict';

const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  recipientId: { type: String, required: true, trim: true, lowercase: true, index: true },
  actorId: { type: String, default: null, trim: true, lowercase: true },
  type: {
    type: String,
    enum: [
      'follow_request',
      'new_follower',
      'follow_accepted',
      'follow_rejected',
      'ppp_interest',
      'ppp_match',
      'note_reply',
      'note_mention',
    ],
    required: true,
  },
  resourceId: { type: String, default: null, trim: true },
  dedupeKey: { type: String, trim: true, default: undefined },
  readAt: { type: Date, default: null },
}, { timestamps: true });

notificationSchema.index({ recipientId: 1, createdAt: -1 });
notificationSchema.index({ recipientId: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });

module.exports = mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
