'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeProfileDisplayName,
  normalizeProfileBio,
  getProfileMetadata,
} = require('./profile-service');

test('normalizes and validates profile display names', () => {
  assert.deepEqual(normalizeProfileDisplayName('  Felipe Santos  '), { ok: true, value: 'Felipe Santos' });
  assert.equal(normalizeProfileDisplayName('').ok, false);
  assert.equal(normalizeProfileDisplayName('x'.repeat(41)).ok, false);
  assert.equal(normalizeProfileDisplayName('nome\nquebrado').ok, false);
  assert.equal(normalizeProfileDisplayName(null).ok, false);
});

test('normalizes profile bio, allows clearing, and enforces the persisted length', () => {
  assert.deepEqual(normalizeProfileBio('  Uma   apresentação  '), { ok: true, value: 'Uma apresentação' });
  assert.deepEqual(normalizeProfileBio('   '), { ok: true, value: null });
  assert.equal(normalizeProfileBio('x'.repeat(151)).ok, false);
  assert.equal(normalizeProfileBio(undefined).ok, false);
});

test('returns safe ISO timestamps for profile account metadata', () => {
  assert.deepEqual(getProfileMetadata({
    createdAt: '2026-01-02T03:04:05.000Z',
    updatedAt: 'invalid',
  }), {
    criadoEm: '2026-01-02T03:04:05.000Z',
    atualizadoEm: null,
  });
});
