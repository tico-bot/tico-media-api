'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseStoryMusicTrackId,
  validateMusicSearchQuery,
} = require('./ticobox-story-music');

test('music selection accepts only opaque library identifiers', () => {
  assert.equal(parseStoryMusicTrackId(undefined), null);
  assert.equal(parseStoryMusicTrackId(null), null);
  assert.equal(parseStoryMusicTrackId('track_2026-01'), 'track_2026-01');
  assert.throws(() => parseStoryMusicTrackId('https://example.com/music.mp3'), {
    status: 400,
    code: 'TICOBOX_INVALID_MUSIC_TRACK',
  });
  assert.throws(() => parseStoryMusicTrackId('../music/file.mp3'), {
    status: 400,
    code: 'TICOBOX_INVALID_MUSIC_TRACK',
  });
  assert.throws(() => parseStoryMusicTrackId({ id: 'track_1' }), {
    status: 400,
    code: 'TICOBOX_INVALID_MUSIC_TRACK',
  });
});

test('music catalogue search is normalized and length-limited', () => {
  assert.equal(validateMusicSearchQuery('  ambient  '), 'ambient');
  assert.equal(validateMusicSearchQuery(undefined), '');
  assert.throws(() => validateMusicSearchQuery('x'.repeat(81)), {
    status: 400,
    code: 'TICOBOX_INVALID_MUSIC_QUERY',
  });
});
