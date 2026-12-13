'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const store = require('./ticobox-store');

async function imageBuffer({ width = 24, height = 24, format = 'png' } = {}) {
  const source = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 40, g: 80, b: 120 },
    },
  });
  if (format === 'jpeg') return source.jpeg().toBuffer();
  if (format === 'webp') return source.webp().toBuffer();
  return source.png().toBuffer();
}

test('TicoBox aceita JPEG, PNG e WebP e padroniza o armazenamento em WebP', async () => {
  for (const [format, contentType] of [
    ['jpeg', 'image/jpeg'],
    ['png', 'image/png'],
    ['webp', 'image/webp'],
  ]) {
    const input = await imageBuffer({ format });
    const result = await store.optimizeImage(input, contentType);
    const metadata = await sharp(result.buffer).metadata();
    assert.equal(result.contentType, 'image/webp');
    assert.equal(metadata.format, 'webp');
    assert.equal(metadata.width, 24);
    assert.equal(metadata.height, 24);
  }
});

test('TicoBox rejeita MIME incompatível, conteúdo inválido e arquivos vazios', async () => {
  const png = await imageBuffer({ format: 'png' });
  await assert.rejects(
    store.optimizeImage(png, 'image/jpeg'),
    /conteúdo do arquivo não corresponde/,
  );
  await assert.rejects(store.optimizeImage(Buffer.from('not-an-image'), 'image/png'), /validar esta imagem/);
  await assert.rejects(store.optimizeImage(Buffer.alloc(0), 'image/png'), /imagem válida/);
});

test('TicoBox impõe o limite de 5 MB antes de decodificar a imagem', async () => {
  const tooLarge = Buffer.alloc(store.MAX_IMAGE_BYTES + 1);
  await assert.rejects(
    store.optimizeImage(tooLarge, 'image/png'),
    error => error.status === 413 && /5 MB/.test(error.message),
  );
});

test('TicoBox limita as dimensões de entrada e reduz imagens para o tamanho de publicação', async () => {
  const tooWide = await imageBuffer({ width: 4100, height: 2 });
  await assert.rejects(store.optimizeImage(tooWide, 'image/png'), /4096/);

  const large = await imageBuffer({ width: 2200, height: 1800 });
  const result = await store.optimizeImage(large, 'image/png');
  const metadata = await sharp(result.buffer).metadata();
  assert.ok(metadata.width <= 1600);
  assert.ok(metadata.height <= 2200);
});
