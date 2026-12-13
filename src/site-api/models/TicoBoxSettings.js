'use strict';

const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  ownerId: { type: String, required: true, trim: true },
  questionsEnabled: { type: Boolean, default: true, required: true },
}, { timestamps: true });

schema.index({ ownerId: 1 }, { unique: true });

module.exports = connection => connection.models.TicoBoxSettings
  || connection.model('TicoBoxSettings', schema);
