'use strict';

const TRACK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
function invalidMusicSelection() {
  const error = new Error('A música selecionada é inválida. Escolha uma faixa da biblioteca.');
  error.status = 400;
  error.code = 'TICOBOX_INVALID_MUSIC_TRACK';
  return error;
}
function parseStoryMusicTrackId(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw invalidMusicSelection();
  const trackId = value.trim();
  if (!TRACK_ID.test(trackId)) throw invalidMusicSelection();
  return trackId;
}
function validateMusicSearchQuery(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.trim().length > 80) {
    const error = new Error('A busca deve ter no máximo 80 caracteres.');
    error.status = 400;
    error.code = 'TICOBOX_INVALID_MUSIC_QUERY';
    throw error;
  }
  return value.trim();
}

module.exports = { parseStoryMusicTrackId, validateMusicSearchQuery };
