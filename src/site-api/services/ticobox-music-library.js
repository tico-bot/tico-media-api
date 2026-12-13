'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const STORY_MAX_SECONDS = 10;
const TRACK_ID = /^[a-f0-9]{64}$/i;
const WINDOWS_LIBRARY_ROOT = 'D:\\Media\\Tico';
let ffmpegPath;
try { ffmpegPath = require('ffmpeg-static'); } catch { ffmpegPath = null; }

function libraryUnavailable() {
  const error = new Error('A biblioteca musical não está disponível neste servidor.');
  error.status = 503;
  error.code = 'TICO_MUSIC_LIBRARY_UNAVAILABLE';
  return error;
}

function invalidTrack() {
  const error = new Error('A faixa selecionada não está disponível na biblioteca.');
  error.status = 404;
  error.code = 'TICO_MUSIC_TRACK_NOT_FOUND';
  return error;
}

function invalidStart() {
  const error = new Error('O trecho escolhido precisa caber nos 10 segundos do Story.');
  error.status = 400;
  error.code = 'TICO_MUSIC_INVALID_START';
  return error;
}

function normalizeSearch(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function createTicoMusicLibrary({ root, transcoder = ffmpegPath } = {}) {
  const libraryRoot = path.resolve(root || process.env.TICO_MUSIC_LIBRARY_ROOT
    || (process.platform === 'win32' ? WINDOWS_LIBRARY_ROOT : ''));
  const catalogPath = path.join(libraryRoot, 'Biblioteca Musical', 'Catálogo', 'catalogo.json');
  let cachedCatalog = null;
  let cachedMtime = 0;

  function loadCatalog() {
    let stat;
    try { stat = fs.statSync(catalogPath); } catch { throw libraryUnavailable(); }
    if (!stat.isFile()) throw libraryUnavailable();
    if (cachedCatalog && cachedMtime === stat.mtimeMs) return cachedCatalog;

    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8')); } catch {
      throw libraryUnavailable();
    }
    if (!Array.isArray(parsed.entries)) throw libraryUnavailable();
    cachedCatalog = parsed.entries.filter(entry => TRACK_ID.test(String(entry.cacheKey || '')));
    cachedMtime = stat.mtimeMs;
    return cachedCatalog;
  }

  function resolveInsideRoot(candidate) {
    const absolute = path.resolve(candidate);
    const relative = path.relative(libraryRoot, absolute);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      if (relative === '') return null;
      return null;
    }
    try {
      const realRoot = fs.realpathSync(libraryRoot);
      const realFile = fs.realpathSync(absolute);
      const realRelative = path.relative(realRoot, realFile);
      if (!realRelative || realRelative === '..'
          || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative)) return null;
      return fs.statSync(realFile).isFile() ? realFile : null;
    } catch {
      return null;
    }
  }

  function resolveAudioFile(entry) {
    const candidates = [];
    for (const link of Array.isArray(entry.links) ? entry.links : []) {
      if (typeof link !== 'string') continue;
      const relative = path.win32.relative(WINDOWS_LIBRARY_ROOT, path.win32.resolve(link));
      if (!relative || relative === '..' || relative.startsWith('..\\')) continue;
      candidates.push(path.resolve(libraryRoot, ...relative.split(/[\\/]+/)));
    }
    candidates.push(path.join(libraryRoot, 'Cache', 'Audio', String(entry.cacheKey) + '.mp3'));
    for (const candidate of candidates) {
      const resolved = resolveInsideRoot(candidate);
      if (resolved) return resolved;
    }
    return null;
  }

  function publicTrack(entry) {
    return {
      trackId: entry.cacheKey,
      title: String(entry.title || entry.sourceTitle || 'Faixa sem título'),
      artist: String(entry.artist || 'Artista não identificado'),
      album: String(entry.album || ''),
      genres: Array.isArray(entry.genres) ? entry.genres.slice(0, 5) : [],
      durationSeconds: Number(entry.duration) || 0,
    };
  }

  function getTrack(trackId) {
    if (typeof trackId !== 'string' || !TRACK_ID.test(trackId)) throw invalidTrack();
    const entry = loadCatalog().find(item => item.cacheKey.toLowerCase() === trackId.toLowerCase());
    if (!entry || Number(entry.duration) < STORY_MAX_SECONDS) throw invalidTrack();
    const audioPath = resolveAudioFile(entry);
    if (!audioPath) throw invalidTrack();
    return { ...publicTrack(entry), audioPath };
  }

  function search(query = '', limit = 30) {
    if (typeof query !== 'string' || query.trim().length > 80) {
      const error = new Error('A busca deve ter no máximo 80 caracteres.');
      error.status = 400;
      error.code = 'TICO_MUSIC_INVALID_QUERY';
      throw error;
    }
    const entries = loadCatalog();
    const normalized = normalizeSearch(query);
    const available = entries.filter(entry => Number(entry.duration) >= STORY_MAX_SECONDS
      && resolveAudioFile(entry));
    const matched = normalized
      ? available.filter(entry => normalizeSearch([
        entry.title, entry.sourceTitle, entry.artist, entry.album,
        ...(Array.isArray(entry.genres) ? entry.genres : []),
      ].join(' ')).includes(normalized))
      : available;
    const boundedLimit = Math.max(1, Math.min(50, Number(limit) || 30));
    return {
      total: matched.length,
      tracks: matched.slice(0, boundedLimit).map(publicTrack),
    };
  }

  function validateSelection(trackId, startSeconds = 0) {
    if (trackId === undefined || trackId === null || trackId === '') {
      if (Number(startSeconds) !== 0) throw invalidStart();
      return { musicTrackId: null, musicStartSeconds: 0 };
    }
    const track = getTrack(trackId);
    const start = Number(startSeconds);
    const maximum = Math.max(0, track.durationSeconds - STORY_MAX_SECONDS);
    if (!Number.isFinite(start) || start < 0 || start > maximum + 0.001) throw invalidStart();
    return {
      musicTrackId: track.trackId,
      musicStartSeconds: Math.round(start * 10) / 10,
    };
  }

  function createPreview(trackId, startSeconds = 0) {
    const track = getTrack(trackId);
    const start = Number(startSeconds);
    const maximum = Math.max(0, track.durationSeconds - STORY_MAX_SECONDS);
    if (!Number.isFinite(start) || start < 0 || start > maximum + 0.001) throw invalidStart();
    if (!transcoder || !fs.existsSync(transcoder)) throw libraryUnavailable();

    return new Promise((resolve, reject) => {
      const args = [
        '-hide_banner', '-loglevel', 'error',
        '-i', track.audioPath,
        '-ss', String(Math.max(0, start)),
        '-t', String(STORY_MAX_SECONDS),
        '-map', '0:a:0', '-vn',
        '-ac', '2', '-ar', '44100',
        '-c:a', 'libmp3lame', '-b:a', '128k',
        '-write_xing', '0', '-id3v2_version', '0',
        '-f', 'mp3', 'pipe:1',
      ];
      const child = spawn(transcoder, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const chunks = [];
      let totalBytes = 0;
      let stderr = '';
      let settled = false;
      const timeout = setTimeout(() => {
        child.kill();
        finish(new Error('A geração do trecho de áudio excedeu o tempo permitido.'));
      }, 30000);

      function finish(error, buffer) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve(buffer);
      }

      child.stdout.on('data', chunk => {
        totalBytes += chunk.length;
        if (totalBytes > 3 * 1024 * 1024) {
          child.kill();
          finish(libraryUnavailable());
          return;
        }
        chunks.push(chunk);
      });
      child.stderr.on('data', chunk => {
        if (stderr.length < 12000) stderr += chunk.toString('utf8');
      });
      child.once('error', () => finish(libraryUnavailable()));
      child.once('close', code => {
        if (code !== 0 || !totalBytes) return finish(libraryUnavailable());
        finish(null, Buffer.concat(chunks));
      });
    });
  }

  return Object.freeze({
    search,
    getTrack,
    validateSelection,
    createPreview,
    root: libraryRoot,
  });
}

const defaultLibrary = createTicoMusicLibrary();

module.exports = {
  createTicoMusicLibrary,
  library: defaultLibrary,
  STORY_MAX_SECONDS,
  TRACK_ID,
};
