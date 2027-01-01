'use strict';

const sharp = require('sharp');
const MAX_BROADCAST_IMAGE_BYTES = 640 * 1024;
const MAX_BROADCAST_IMAGE_SIDE = 1600;
const MAX_BROADCAST_BASE64_LENGTH = Math.ceil(MAX_BROADCAST_IMAGE_BYTES / 3) * 4;

// Only browser-prepared, bounded JPEG bytes. Never fetch remote URLs or accept SVG.
async function decodeBroadcastImage(value) {
  if (typeof value !== 'string' || !value.length ||
      value.length > MAX_BROADCAST_BASE64_LENGTH || value.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('Imagem inválida ou acima do limite permitido.');
  }
  const buffer = Buffer.from(value, 'base64');
  if (!buffer.length || buffer.length > MAX_BROADCAST_IMAGE_BYTES ||
      buffer.toString('base64') !== value || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw new Error('Imagem inválida ou acima do limite permitido.');
  }
  try {
    const image = sharp(buffer, { failOn: 'error', limitInputPixels: MAX_BROADCAST_IMAGE_SIDE ** 2 });
    const metadata = await image.metadata();
    if (metadata.format !== 'jpeg' || !metadata.width || !metadata.height ||
        metadata.width > MAX_BROADCAST_IMAGE_SIDE || metadata.height > MAX_BROADCAST_IMAGE_SIDE) {
      throw new Error('Formato ou dimensões inválidos.');
    }
    // Decode once to reject truncated/corrupt payloads while bounding memory.
    await image.stats();
    return buffer;
  } catch {
    throw new Error('Não foi possível validar a imagem JPEG do comunicado.');
  }
}

module.exports = { decodeBroadcastImage, MAX_BROADCAST_BASE64_LENGTH };
