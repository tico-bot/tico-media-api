'use strict';

const mongoose = require('mongoose');

const socialReportSchema = new mongoose.Schema({
  reporterId: { type: String, required: true, trim: true, lowercase: true },
  reportedId: { type: String, required: true, trim: true, lowercase: true },
  reason: {
    type: String,
    required: true,
    enum: ['spam', 'harassment', 'impersonation', 'inappropriate', 'scam', 'other'],
  },
  details: { type: String, trim: true, maxlength: 1000, default: '' },
  status: {
    type: String,
    enum: ['pending', 'reviewed', 'actioned', 'dismissed'],
    default: 'pending',
    index: true,
  },
}, { timestamps: true });

socialReportSchema.index({ reportedId: 1, status: 1, createdAt: -1 });
socialReportSchema.index({ reporterId: 1, reportedId: 1, createdAt: -1 });

module.exports = mongoose.models.SocialReport || mongoose.model('SocialReport', socialReportSchema);
