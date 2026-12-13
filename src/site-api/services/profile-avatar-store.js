'use strict';

const mongoose = require('mongoose');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const DATABASE_NAME = 'social_tico';
const BUCKET_NAME = 'profileAvatars';

let connectionPromise = null;
let connection = null;
let ownsConnection = true;
let bucketOverride = null;
const namedBuckets = new Map();
const profileLocks = new Map();

function unavailableError() {
  const error = new Error('Armazenamento de fotos temporariamente indisponível.');
  error.code = 'PROFILE_AVATAR_STORE_UNAVAILABLE';
  return error;
}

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
    if (profileLocks.get(profileId) === current) profileLocks.delete(profileId);
  }
}

async function getBucket() {
  if (bucketOverride) return bucketOverride;
  if (!connectionPromise) {
    const uri = String(process.env.MONGODB_SOCIAL_URI || '').trim();
    if (!uri) throw unavailableError();

    const pending = mongoose.createConnection(uri, {
      dbName: DATABASE_NAME,
      serverSelectionTimeoutMS: 10000,
      maxPoolSize: 8,
      minPoolSize: 0,
      autoIndex: false,
    });
    connectionPromise = pending.asPromise()
      .then(ready => {
        connection = ready;
        return new mongoose.mongo.GridFSBucket(ready.db, { bucketName: BUCKET_NAME });
      })
      .catch(error => {
        connectionPromise = null;
        connection = null;
        throw error;
      });
  }
  return connectionPromise;
}

async function getConnection() {
  await getBucket();
  if (!connection) throw unavailableError();
  return connection;
}

// Permite ao backend unificado compartilhar a mesma conexão Social-Tico
// entre mídia, avatares e armazenamento de Stories, sem abrir pools duplicados.
function useExternalConnection(value) {
  if (!value?.db) throw new TypeError('Uma conexão MongoDB ativa é obrigatória.');
  connection = value;
  ownsConnection = false;
  connectionPromise = Promise.resolve(
    new mongoose.mongo.GridFSBucket(value.db, { bucketName: BUCKET_NAME }),
  );
  namedBuckets.clear();
}

async function getNamedBucket(bucketName) {
  const name = String(bucketName || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw new TypeError('Nome de bucket inválido.');
  if (!namedBuckets.has(name)) {
    const ready = await getConnection();
    namedBuckets.set(name, new mongoose.mongo.GridFSBucket(ready.db, { bucketName: name }));
  }
  return namedBuckets.get(name);
}

async function listFiles(bucket, profileId) {
  return bucket.find({ filename: profileId })
    .sort({ uploadDate: -1 })
    .toArray();
}

async function save(profileId, buffer, contentType = 'image/webp') {
  return withProfileLock(profileId, async () => {
    const bucket = await getBucket();
    const upload = bucket.openUploadStream(profileId, {
      contentType,
      metadata: { profileId },
    });
    await pipeline(Readable.from(buffer), upload);

    // A nova foto só substitui as antigas depois de o upload terminar.
    const files = await listFiles(bucket, profileId);
    await Promise.all(files
      .filter(file => String(file._id) !== String(upload.id))
      .map(file => bucket.delete(file._id).catch(() => undefined)));

    return { updatedAt: new Date() };
  });
}

async function listMetadata(profileIds = []) {
  const ids = [...new Set((Array.isArray(profileIds) ? profileIds : [])
    .map(value => String(value || '').toLowerCase())
    .filter(value => /^[a-f0-9]{24}$/.test(value)))];
  if (!ids.length) return new Map();

  const bucket = await getBucket();
  const files = await bucket.find({ filename: { $in: ids } })
    .sort({ uploadDate: -1 })
    .toArray();
  const metadata = new Map();
  for (const file of files) {
    if (!metadata.has(file.filename)) {
      metadata.set(file.filename, {
        updatedAt: file.uploadDate || null,
        contentType: file.contentType || 'application/octet-stream',
      });
    }
  }
  return metadata;
}

async function get(profileId) {
  return withProfileLock(profileId, async () => {
    const bucket = await getBucket();
    const [file] = await listFiles(bucket, profileId);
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
      contentType: file.contentType || 'application/octet-stream',
      updatedAt: file.uploadDate || null,
    };
  });
}

async function remove(profileId) {
  return withProfileLock(profileId, async () => {
    const bucket = await getBucket();
    const files = await listFiles(bucket, profileId);
    await Promise.all(files.map(file => bucket.delete(file._id)));
    return files.length;
  });
}

async function close() {
  const pending = connectionPromise;
  const current = connection;
  const shouldClose = ownsConnection;
  connectionPromise = null;
  connection = null;
  ownsConnection = true;
  bucketOverride = null;
  namedBuckets.clear();
  if (pending) {
    try { await pending; } catch {}
  }
  if (current && shouldClose) await current.close();
}

function setBucketForTests(bucket) {
  bucketOverride = bucket || null;
}

module.exports = { save, get, listMetadata, remove, close, getConnection, getNamedBucket, useExternalConnection, setBucketForTests };
