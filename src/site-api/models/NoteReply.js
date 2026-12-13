'use strict';

const mongoose = require('mongoose');

const noteReplySchema = new mongoose.Schema({
  noteId: { type: String, required: true, trim: true },
  noteOwnerId: { type: String, required: true, trim: true, lowercase: true },
  senderId: { type: String, required: true, trim: true, lowercase: true },
  text: { type: String, required: true, trim: true, maxlength: 250 },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

noteReplySchema.index({ noteOwnerId: 1, createdAt: -1 });
noteReplySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.NoteReply || mongoose.model('NoteReply', noteReplySchema);
