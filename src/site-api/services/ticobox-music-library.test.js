'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ffmpeg = require('ffmpeg-static');
const ffmpegAvailable = typeof ffmpeg === 'string' && fs.existsSync(ffmpeg);
const { createTicoMusicLibrary, STORY_MAX_SECONDS } = require('./ticobox-music-library');

function createFixture({ generateAudio = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-music-library-'));
  const audioDirectory = path.join(root, 'Biblioteca Musical', 'Por Artista', 'Sample Artist');
  const catalogDirectory = path.join(root, 'Biblioteca Musical', 'Catálogo');
  fs.mkdirSync(audioDirectory, { recursive: true });
  fs.mkdirSync(catalogDirectory, { recursive: true });
  const audioPath = path.join(audioDirectory, 'Sample Song.mp3');
  if (generateAudio) {
    assert.ok(ffmpegAvailable, 'ffmpeg-static deve estar instalado para gerar áudio real.');
    const generated = spawnSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=18',
      '-q:a', '7', '-y', audioPath,
    ], { encoding: 'utf8' });
    assert.equal(generated.status, 0, generated.stderr || 'Não foi possível criar o áudio de teste.');
  } else {
    // Os testes de catálogo e validação de caminho só precisam de um arquivo existente.
    fs.writeFileSync(audioPath, Buffer.from('fixture-audio'));
  }

  const trackId = 'a'.repeat(64);
  const entry = {
    cacheKey: trackId,
    title: 'Sample Song',
    artist: 'Sample Artist',
    album: 'Test Album',
    genres: ['Pop'],
    duration: 18,
    links: ['D:\\Media\\Tico\\Biblioteca Musical\\Por Artista\\Sample Artist\\Sample Song.mp3'],
  };
  fs.writeFileSync(path.join(catalogDirectory, 'catalogo.json'), JSON.stringify({
    version: 1, entries: [entry],
  }), 'utf8');
  return { root, audioPath, trackId };
}

test('catálogo resolve apenas arquivos dentro da biblioteca e devolve metadados seguros', t => {
  const fixture = createFixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const library = createTicoMusicLibrary({ root: fixture.root });

  const result = library.search('sample artist');
  assert.equal(result.total, 1);
  assert.deepEqual(result.tracks[0], {
    trackId: fixture.trackId,
    title: 'Sample Song',
    artist: 'Sample Artist',
    album: 'Test Album',
    genres: ['Pop'],
    durationSeconds: 18,
  });
  assert.equal(Object.hasOwn(result.tracks[0], 'audioPath'), false);
  assert.equal(library.getTrack(fixture.trackId).audioPath, fixture.audioPath);
});

test('trecho musical fica entre zero e a posição máxima de 10 segundos', t => {
  const fixture = createFixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const library = createTicoMusicLibrary({ root: fixture.root });

  assert.equal(STORY_MAX_SECONDS, 10);
  assert.deepEqual(library.validateSelection(fixture.trackId, 8), {
    musicTrackId: fixture.trackId,
    musicStartSeconds: 8,
  });
  assert.throws(() => library.validateSelection(fixture.trackId, 8.1), {
    status: 400,
    code: 'TICO_MUSIC_INVALID_START',
  });
  assert.throws(() => library.getTrack('../outside'), {
    status: 404,
    code: 'TICO_MUSIC_TRACK_NOT_FOUND',
  });
});

test('prévia processada contém somente o trecho solicitado e não a faixa inteira', async t => {
  if (!ffmpegAvailable) {
    const fixture = createFixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    const library = createTicoMusicLibrary({ root: fixture.root, transcoder: null });
    await assert.rejects(() => library.createPreview(fixture.trackId, 4.5), {
      status: 503,
      code: 'TICO_MUSIC_LIBRARY_UNAVAILABLE',
    });
    return;
  }

  const fixture = createFixture({ generateAudio: true });
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const library = createTicoMusicLibrary({ root: fixture.root });

  const preview = await library.createPreview(fixture.trackId, 4.5);
  assert.ok(Buffer.isBuffer(preview));
  assert.ok(preview.length > 1000);
  const decoded = spawnSync(ffmpeg, ['-hide_banner', '-i', 'pipe:0', '-f', 'null', '-'], {
    input: preview,
    encoding: 'utf8',
  });
  assert.equal(decoded.status, 0, decoded.stderr);
  const match = String(decoded.stderr).match(/time=(\d+):(\d+):([\d.]+)/);
  assert.ok(match, decoded.stderr);
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  assert.ok(seconds <= STORY_MAX_SECONDS + 0.1, 'O recorte ultrapassou os 10 segundos: ' + seconds);
});
