'use strict';

const express = require('express');
const { parseStoryMusicTrackId, validateMusicSearchQuery } = require('../services/ticobox-story-music');
const { STORY_MAX_SECONDS } = require('../services/ticobox-music-library');

function readMusicSelection(musicLibrary, trackIdValue, startValue) {
  const trackId = parseStoryMusicTrackId(trackIdValue);
  const startSeconds = startValue === undefined || startValue === null || startValue === ''
    ? 0
    : Number(startValue);
  if (!trackId && startSeconds !== 0) {
    const error = new Error('O ponto inicial exige uma música selecionada.');
    error.status = 400;
    error.code = 'TICO_MUSIC_INVALID_START';
    throw error;
  }
  return musicLibrary.validateSelection(trackId, startSeconds);
}

function createTicoBoxStoryMusicRouter({ auth, accountAuth, musicLibrary } = {}) {
  const router = express.Router();

  router.get('/stories/music/catalog', auth, accountAuth, (req, res) => {
    try {
      const query = validateMusicSearchQuery(req.query?.q);
      res.set('Cache-Control', 'private, no-store');
      return res.json(musicLibrary.search(query, 30));
    } catch (error) {
      return res.status(error.status || 500).json({
        error: error.message || 'Não foi possível consultar a biblioteca musical.',
        code: error.code || 'TICO_MUSIC_CATALOG_ERROR',
      });
    }
  });

  router.get('/stories/music/:trackId/preview', auth, accountAuth, async (req, res) => {
    try {
      const selection = readMusicSelection(musicLibrary, req.params.trackId, req.query?.start);
      const preview = await musicLibrary.createPreview(
        selection.musicTrackId,
        selection.musicStartSeconds,
      );
      return res.status(200).set({
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(preview.length),
        'Cache-Control': 'private, no-store',
        'X-Tico-Story-Duration': String(STORY_MAX_SECONDS),
      }).send(preview);
    } catch (error) {
      return res.status(error.status || 500).json({
        error: error.message || 'Não foi possível gerar o trecho de música.',
        code: error.code || 'TICO_MUSIC_PREVIEW_ERROR',
      });
    }
  });

  return router;
}

module.exports = { createTicoBoxStoryMusicRouter, readMusicSelection };
