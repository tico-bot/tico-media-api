'use strict';

const sharp = require('sharp');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const profileAvatarStore = require('./profile-avatar-store');

const DATABASE_NAME = 'social_tico';
const BUCKET_NAME = 'ticoStories';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 4096;
const OUTPUT_MAX_WIDTH = 1600;
const OUTPUT_MAX_HEIGHT = 2200;

let modelsOverride = null;
let bucketOverride = null;
let indexedConnection = null;
let indexesPromise = null;

function unavailableError() {
  const error = new Error('O banco Social-Tico não está configurado ou está indisponível.');
  error.code = 'TICOBOX_STORAGE_UNAVAILABLE';
  return error;
}

async function getModels() {
  if (modelsOverride) return modelsOverride;
  let connection;
  try {
    connection = await profileAvatarStore.getConnection();
  } catch {
    throw unavailableError();
  }
  if (!connection?.db || connection.name !== DATABASE_NAME) throw unavailableError();
  const models = {
    Question: require('../models/TicoBoxQuestion')(connection),
    Story: require('../models/TicoBoxStory')(connection),
    Settings: require('../models/TicoBoxSettings')(connection),
    Report: require('../models/TicoBoxReport')(connection),
  };
  if (indexedConnection !== connection) {
    indexedConnection = connection;
    indexesPromise = null;
  }
  if (!indexesPromise) {
    indexesPromise = Promise.all(Object.values(models).map(model => model.createIndexes()))
      .catch(error => {
        indexesPromise = null;
        throw error;
      });
  }
  await indexesPromise;
  return models;
}

async function getBucket() {
  if (bucketOverride) return bucketOverride;
  try {
    return await profileAvatarStore.getNamedBucket(BUCKET_NAME);
  } catch {
    throw unavailableError();
  }
}

async function optimizeImage(buffer, contentType) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error('Selecione uma imagem válida.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    const error = new Error('A imagem deve ter no máximo 5 MB.');
    error.status = 413;
    throw error;
  }

  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!allowedTypes.has(String(contentType || '').toLowerCase())) {
    throw new Error('Formato não permitido. Utilize JPG, PNG ou WebP.');
  }

  let metadata;
  try {
    metadata = await sharp(buffer, {
      failOn: 'error',
      limitInputPixels: MAX_IMAGE_DIMENSION * MAX_IMAGE_DIMENSION,
      animated: false,
    }).metadata();
  } catch {
    throw new Error('Não foi possível validar esta imagem.');
  }

  const expectedFormat = {
    'image/jpeg': 'jpeg',
    'image/png': 'png',
    'image/webp': 'webp',
  }[String(contentType).toLowerCase()];

  if (metadata.format !== expectedFormat) {
    throw new Error('O conteúdo do arquivo não corresponde ao formato informado.');
  }
  if (!metadata.width || !metadata.height
      || metadata.width > MAX_IMAGE_DIMENSION
      || metadata.height > MAX_IMAGE_DIMENSION) {
    throw new Error('A imagem deve ter no máximo 4096 × 4096 pixels.');
  }

  const optimized = await sharp(buffer, {
    failOn: 'error',
    limitInputPixels: MAX_IMAGE_DIMENSION * MAX_IMAGE_DIMENSION,
  })
    .rotate()
    .resize({
      width: OUTPUT_MAX_WIDTH,
      height: OUTPUT_MAX_HEIGHT,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 82, effort: 4 })
    .toBuffer();

  if (!optimized.length || optimized.length > MAX_IMAGE_BYTES) {
    throw new Error('Não foi possível preparar esta imagem dentro do limite permitido.');
  }
  return { buffer: optimized, contentType: 'image/webp' };
}

async function saveImage(storyId, ownerId, buffer) {
  const bucket = await getBucket();
  const stream = bucket.openUploadStream(String(storyId), {
    contentType: 'image/webp',
    metadata: { storyId: String(storyId), ownerId: String(ownerId) },
  });
  await pipeline(Readable.from(buffer), stream);
  return String(stream.id);
}

async function getImage(storyId) {
  const bucket = await getBucket();
  const files = await bucket.find({ filename: String(storyId) }).sort({ uploadDate: -1 }).limit(1).toArray();
  const file = files[0];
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
  };
}

async function removeImage(storyId) {
  const bucket = await getBucket();
  const files = await bucket.find({ filename: String(storyId) }).toArray();
  await Promise.all(files.map(file => bucket.delete(file._id).catch(() => undefined)));
  return files.length;
}

async function cleanupExpiredStories(Story, now = new Date()) {
  const expired = await Story.find({ expiresAt: { $lte: now } }).select('_id type').lean();
  if (!expired.length) return 0;
  for (const story of expired) {
    if (story.type === 'photo') await removeImage(story._id).catch(() => undefined);
  }
  await Story.deleteMany({ _id: { $in: expired.map(story => story._id) } });
  return expired.length;
}

function setModelsForTests(models) {
  modelsOverride = models || null;
}

function setBucketForTests(bucket) {
  bucketOverride = bucket || null;
}

module.exports = {
  DATABASE_NAME,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_DIMENSION,
  optimizeImage,
  getModels,
  saveImage,
  getImage,
  removeImage,
  cleanupExpiredStories,
  setModelsForTests,
  setBucketForTests,
};
