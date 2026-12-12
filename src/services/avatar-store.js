'use strict';

const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const mongoose = require('mongoose');

const BUCKET_NAME = 'profileAvatars';

function createAvatarStore(db, bucketName = BUCKET_NAME) {
  if (!db) throw new TypeError('Uma conexão MongoDB válida é obrigatória.');
  const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName });

  async function listFiles(profileId) {
    return bucket.find({ filename: profileId }).sort({ uploadDate: -1 }).toArray();
  }

  async function save(profileId, buffer, contentType = 'image/webp') {
    const upload = bucket.openUploadStream(profileId, {
      contentType,
      metadata: { profileId },
    });
    await pipeline(Readable.from(buffer), upload);

    const previousFiles = await listFiles(profileId);
    await Promise.all(previousFiles
      .filter(file => String(file._id) !== String(upload.id))
      .map(file => bucket.delete(file._id).catch(() => undefined)));

    return { updatedAt: new Date() };
  }

  async function get(profileId) {
    const [file] = await listFiles(profileId);
    if (!file) return null;

    const chunks = [];
    await new Promise((resolve, reject) => {
      const stream = bucket.openDownloadStream(file._id);
      stream.on('data', chunk => chunks.push(Buffer.from(chunk)));
      stream.once('error', reject);
      stream.once('end', resolve);
    });

    return {
      data: Buffer.concat(chunks),
      contentType: file.contentType || 'image/webp',
      updatedAt: file.uploadDate || null,
    };
  }

  async function remove(profileId) {
    const files = await listFiles(profileId);
    await Promise.all(files.map(file => bucket.delete(file._id)));
    return files.length;
  }

  return Object.freeze({ save, get, remove });
}

module.exports = { createAvatarStore, BUCKET_NAME };
