'use strict';

const mongoose = require('mongoose');
const { MAX_BROADCAST_BASE64_LENGTH } = require('../utils/broadcast-image');

const BroadcastTargetSchema = new mongoose.Schema({
  jid: { type: String, required: true, maxlength: 100 },
  nome: { type: String, default: 'Grupo', maxlength: 100 },
  status: {
    type: String,
    enum: ['pending', 'sending', 'sent', 'failed'],
    default: 'pending',
  },
  error: { type: String, default: null, maxlength: 180 },
  sentAt: { type: Date, default: null },
}, { _id: false });

const MessageBroadcastSchema = new mongoose.Schema({
  message: { type: String, required: true, maxlength: 4000 },
  imageBase64: { type: String, maxlength: MAX_BROADCAST_BASE64_LENGTH, default: null, select: false },
  sendingMode: { type: String, enum: ['seguro', 'equilibrado', 'rapido'], default: 'seguro' },
  createdBy: { type: String, default: 'admin', maxlength: 180 },
  status: {
    type: String,
    enum: ['queued', 'sending', 'completed', 'completed_with_errors', 'failed'],
    default: 'queued',
    index: true,
  },
  targets: { type: [BroadcastTargetSchema], default: [] },
  sentCount: { type: Number, default: 0 },
  failedCount: { type: Number, default: 0 },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

MessageBroadcastSchema.index({ createdAt: -1 });
MessageBroadcastSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

module.exports = mongoose.models.MessageBroadcast ||
  mongoose.model('MessageBroadcast', MessageBroadcastSchema);
