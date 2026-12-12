'use strict';

const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { GridFSBucket } = require('mongodb');

const BUCKET_NAME = 'profileAvatars';
const profileLocks = new Map();

async function withProfileLock(profileId, operation) {
  const previous = profileLocks.get(profileId) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  profileLocks.set(profileId, current);
  await previous;

  try {
    return await operation();
  } finally {
    release();
    if (profileLocks.get(profileId) === current) {
      profileLocks.delete(profileId);
    }
  }
}

function createAvatarStore(db, bucketName = BUCKET_NAME) {
  if (!db) throw new TypeError('Uma conexão MongoDB válida é obrigatória.');
  const bucket = new GridFSBucket(db, { bucketName });

  async function listFiles(profileId) {
    return bucket.find({ filename: profileId })
      .sort({ uploadDate: -1 })
      .toArray();
  }

  async function save(profileId, buffer, contentType = 'image/webp') {
    return withProfileLock(profileId, async () => {
      const upload = bucket.openUploadStream(profileId, {
        contentType,
        metadata: { profileId },
      });
      await pipeline(Readable.from(buffer), upload);

      // A imagem anterior só é removida depois que o novo upload termina.
      const previousFiles = await listFiles(profileId);
      await Promise.all(previousFiles
        .filter(file => String(file._id) !== String(upload.id))
        .map(file => bucket.delete(file._id).catch(() => undefined)));

      return { updatedAt: new Date() };
    });
  }

  async function get(profileId) {
    return withProfileLock(profileId, async () => {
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
    });
  }

  async function remove(profileId) {
    return withProfileLock(profileId, async () => {
      const files = await listFiles(profileId);
      await Promise.all(files.map(file => bucket.delete(file._id)));
      return files.length;
    });
  }

  return Object.freeze({ save, get, remove });
}

module.exports = { createAvatarStore, BUCKET_NAME };
