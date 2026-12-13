'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTicoBoxRouter } = require('./api.ticobox');

const OWNER = 'owner@tico.test';
const OWNER_LID = 'owner-lid@tico.test';
const FOLLOWER = 'follower@tico.test';
const STRANGER = 'stranger@tico.test';
const QUESTION_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const STORY_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const MUSIC_TRACK_ID = 'library_track_01';

const musicLibrary = {
  search(query) {
    return {
      total: 1,
      tracks: [{
        trackId: MUSIC_TRACK_ID,
        title: 'Library Track',
        artist: 'Test Artist',
        album: '',
        genres: ['Pop'],
        durationSeconds: 32,
      }],
    };
  },
  validateSelection(trackId, startSeconds = 0) {
    if (!trackId) {
      if (Number(startSeconds) !== 0) {
        const error = new Error('O ponto inicial exige uma música selecionada.');
        error.status = 400;
        error.code = 'TICO_MUSIC_INVALID_START';
        throw error;
      }
      return { musicTrackId: null, musicStartSeconds: 0 };
    }
    if (trackId !== MUSIC_TRACK_ID) {
      const error = new Error('A faixa não existe.');
      error.status = 404;
      error.code = 'TICO_MUSIC_TRACK_NOT_FOUND';
      throw error;
    }
    const start = Number(startSeconds);
    if (!Number.isFinite(start) || start < 0 || start > 22) {
      const error = new Error('O trecho não cabe nos 10 segundos do Story.');
      error.status = 400;
      error.code = 'TICO_MUSIC_INVALID_START';
      throw error;
    }
    return { musicTrackId: trackId, musicStartSeconds: start };
  },
  async createPreview(trackId, startSeconds) {
    this.validateSelection(trackId, startSeconds);
    return Buffer.from('fake-10-second-preview');
  },
};

let server;
let baseUrl;
let questions;
let stories;
let settings;
let reports;
let follows;
let blocks;
let savedImages;
let users;

function clone(value) {
  if (!value) return value;
  const output = { ...value };
  delete output.save;
  return output;
}

function matches(record, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some(clause => matches(record, clause));
    const actual = record?.[key];
    if (expected && typeof expected === 'object' && '$in' in expected) return expected.$in.includes(actual);
    if (expected && typeof expected === 'object' && '$ne' in expected) return Array.isArray(actual) ? !actual.includes(expected.$ne) : actual !== expected.$ne;
    if (expected && typeof expected === 'object' && '$gt' in expected) return new Date(actual).getTime() > new Date(expected.$gt).getTime();
    if (Array.isArray(actual)) return actual.includes(expected);
    return actual === expected;
  });
}

function query(value, mapRecord = clone) {
  const result = {
    select() { return this; },
    sort() { return this; },
    limit() { return this; },
    lean() { return Promise.resolve(Array.isArray(value) ? value.map(mapRecord) : mapRecord(value)); },
    then(resolve, reject) {
      return Promise.resolve(Array.isArray(value) ? value.map(mapRecord) : value).then(resolve, reject);
    },
  };
  return result;
}

function reset() {
  questions = [];
  stories = [];
  reports = [];
  follows = [{ followerId: FOLLOWER, followingId: OWNER, status: 'accepted' }];
  blocks = [];
  savedImages = new Map();
  settings = new Map();
  users = new Map([
    [OWNER, {
      idWhatsApp: OWNER, uid: 'cccccccccccccccccccccccc',
      username: 'owner', displayName: 'Owner Example',
      avatarUpdatedAt: new Date('2026-12-12T10:00:00.000Z'),
    }],
    [FOLLOWER, {
      idWhatsApp: FOLLOWER, uid: 'dddddddddddddddddddddddd',
      username: 'follower', displayName: 'Follower Example',
    }],
    [STRANGER, {
      idWhatsApp: STRANGER, uid: 'eeeeeeeeeeeeeeeeeeeeeeee',
      username: 'stranger', displayName: 'Stranger Example',
    }],
  ]);
}

function makeDoc(record, collection) {
  const document = { ...record };
  document.save = async () => {
    const index = collection.findIndex(item => String(item._id) === String(document._id));
    if (index >= 0) collection[index] = clone(document);
    return document;
  };
  return document;
}

const Question = {
  async create(data) {
    const record = {
      ...data,
      _id: data._id || QUESTION_ID,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    questions.push(record);
    return makeDoc(record, questions);
  },
  find(filter) {
    return query(questions.filter(record => matches(record, filter))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
  },
  findOne(filter) {
    const record = questions.find(item => matches(item, filter)) || null;
    return query(record ? makeDoc(record, questions) : null);
  },
  findOneAndUpdate(filter, update) {
    const record = questions.find(item => matches(item, filter));
    if (!record) return query(null);
    Object.assign(record, update.$set || {});
    return query(makeDoc(record, questions));
  },
  async deleteOne(filter) {
    const index = questions.findIndex(record => matches(record, filter));
    if (index < 0) return { deletedCount: 0 };
    questions.splice(index, 1);
    return { deletedCount: 1 };
  },
  async updateOne(filter, update) {
    const record = questions.find(item => matches(item, filter));
    if (!record) return { modifiedCount: 0 };
    Object.assign(record, update.$set || {});
    return { modifiedCount: 1 };
  },
};

const Story = {
  async create(data) {
    const record = {
      ...data,
      _id: data._id || STORY_ID,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    stories.push(record);
    return makeDoc(record, stories);
  },
  find(filter) {
    return query(stories.filter(record => matches(record, filter))
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)));
  },
  findOne(filter) {
    return query(stories.find(item => matches(item, filter)) || null);
  },
  findOneAndUpdate(filter, update) {
    const record = stories.find(item => matches(item, filter));
    if (!record) return query(null);
    if (update.$addToSet?.likes) {
      record.likes = [...new Set([...(record.likes || []), update.$addToSet.likes])];
    }
    if (update.$addToSet?.views) {
      record.views = [...new Set([...(record.views || []), update.$addToSet.views])];
    }
    if (update.$pull?.likes?.$in) {
      record.likes = (record.likes || []).filter(id => !update.$pull.likes.$in.includes(id));
    }
    if (update.$push?.comments) record.comments = [...(record.comments || []), update.$push.comments];
    if (update.$pull?.comments?._id?.$in) {
      const removedIds = new Set(update.$pull.comments._id.$in.map(String));
      record.comments = (record.comments || []).filter(comment => !removedIds.has(String(comment._id)));
    }
    return query(makeDoc(record, stories));
  },
  findOneAndDelete(filter) {
    const index = stories.findIndex(item => matches(item, filter));
    if (index < 0) return query(null);
    const [removed] = stories.splice(index, 1);
    return query(removed);
  },
  async deleteMany(filter) {
    const before = stories.length;
    stories = stories.filter(item => !matches(item, filter));
    return { deletedCount: before - stories.length };
  },
};

const Settings = {
  findOne(filter) {
    return query(settings.get(filter.ownerId) || null);
  },
  findOneAndUpdate(filter, update) {
    const current = settings.get(filter.ownerId) || { ownerId: filter.ownerId, questionsEnabled: true };
    Object.assign(current, update.$setOnInsert || {}, update.$set || {});
    settings.set(filter.ownerId, current);
    return query(current);
  },
};

const Report = {
  async create(data) {
    reports.push({ ...data, _id: 'report-' + reports.length, createdAt: new Date() });
    return reports[reports.length - 1];
  },
};

const store = {
  MAX_IMAGE_BYTES: 5 * 1024 * 1024,
  async getModels() { return { Question, Story, Settings, Report }; },
  async cleanupExpiredStories() {},
  async optimizeImage(buffer, contentType) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Selecione uma imagem válida.');
    if (buffer.length > 5 * 1024 * 1024) {
      const error = new Error('A imagem deve ter no máximo 5 MB.');
      error.status = 413;
      throw error;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
      throw new Error('Formato não permitido.');
    }
    return { buffer: Buffer.from('optimized-webp'), contentType: 'image/webp' };
  },
  async saveImage(storyId, ownerId, buffer) {
    savedImages.set(String(storyId), { ownerId, buffer });
  },
  async getImage(storyId) {
    const item = savedImages.get(String(storyId));
    return item ? { data: item.buffer, contentType: 'image/webp' } : null;
  },
  async removeImage(storyId) {
    return savedImages.delete(String(storyId)) ? 1 : 0;
  },
};

const Usuario = {
  findOne(filter) {
    let person = null;
    if (filter.username) person = [...users.values()].find(user => user.username === filter.username) || null;
    if (filter.idWhatsApp) person = users.get(filter.idWhatsApp) || null;
    return query(person);
  },
  find(filter) {
    const ids = filter?.idWhatsApp?.$in || [];
    return query([...users.values()].filter(user => ids.includes(user.idWhatsApp)));
  },
};
const Follow = {
  find(filter) { return query(follows.filter(item => matches(item, filter))); },
  findOne(filter) { return query(follows.find(item => matches(item, filter)) || null); },
};
const UserBlock = {
  find(filter) { return query(blocks.filter(item => matches(item, filter))); },
  findOne(filter) { return query(blocks.find(item => matches(item, filter)) || null); },
};

async function call(path, { method = 'GET', user, body, headers = {} } = {}) {
  return fetch(baseUrl + path, {
    method,
    headers: {
      ...(user ? { Authorization: 'Bearer ' + user } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test.before(async () => {
  reset();
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/ticobox', createTicoBoxRouter({
    auth(req, res, next) {
      const user = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (!users.has(user)) return res.status(401).json({ error: 'Token ausente ou inválido.' });
      req.user = { idWhatsApp: user };
      return next();
    },
    accountAuth(req, res, next) { return next(); },
    Usuario, Follow, UserBlock, store, env: { NODE_ENV: 'test' },
    resolveIdentityAliases: async ids => ids.flatMap(id => (
      id === OWNER || id === OWNER_LID ? [OWNER, OWNER_LID] : [id]
    )),
    musicLibrary,
  }));
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port + '/api/ticobox';
});

test.after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test('link público TicoBox expõe apenas o perfil e aceita perguntas sem identidade do remetente', async () => {
  reset();
  const profileResponse = await call('/public/owner');
  assert.equal(profileResponse.status, 200);
  const profile = await profileResponse.json();
  assert.equal(profile.profile.username, 'owner');
  assert.equal(profile.maxQuestionLength, 500);
  assert.equal(Object.hasOwn(profile.profile, 'idWhatsApp'), false);

  const sent = await call('/public/owner/questions', {
    method: 'POST',
    body: { text: 'Qual é seu maior sonho?', website: '' },
    headers: { Referer: 'https://example.invalid/' },
  });
  assert.equal(sent.status, 201);
  assert.deepEqual(await sent.json(), { received: true });
  assert.equal(questions.length, 1);
  assert.deepEqual(Object.keys(questions[0]).sort(), [
    '_id', 'createdAt', 'ownerId', 'status', 'text', 'updatedAt',
  ].sort());
  assert.equal(questions[0].ownerId, OWNER);
  assert.equal(questions[0].text, 'Qual é seu maior sonho?');
  assert.equal(Object.hasOwn(questions[0], 'senderId'), false);
  assert.equal(Object.hasOwn(questions[0], 'ip'), false);
  assert.equal(Object.hasOwn(questions[0], 'userAgent'), false);
});

test('link público respeita desligamento de perguntas e valida tamanho e conteúdo', async () => {
  reset();
  settings.set(OWNER, { ownerId: OWNER, questionsEnabled: false });
  const closed = await call('/public/owner/questions', { method: 'POST', body: { text: 'Olá' } });
  assert.equal(closed.status, 404);
  assert.equal(questions.length, 0);

  settings.set(OWNER, { ownerId: OWNER, questionsEnabled: true });
  const empty = await call('/public/owner/questions', { method: 'POST', body: { text: '   ' } });
  assert.equal(empty.status, 400);
  const long = await call('/public/owner/questions', { method: 'POST', body: { text: 'x'.repeat(501) } });
  assert.equal(long.status, 400);
  assert.equal(questions.length, 0);
});

test('caixa de entrada é privada e só o proprietário pode responder ou arquivar', async () => {
  reset();
  await Question.create({ ownerId: OWNER, text: 'Pergunta privada', status: 'new' });

  const strangerInbox = await call('/inbox', { user: STRANGER });
  assert.equal(strangerInbox.status, 200);
  assert.equal((await strangerInbox.json()).total, 0);

  const ownerInbox = await call('/inbox', { user: OWNER });
  assert.equal(ownerInbox.status, 200);
  assert.equal((await ownerInbox.json()).questions[0].text, 'Pergunta privada');

  const denied = await call('/questions/' + QUESTION_ID + '/answer', {
    method: 'POST', user: STRANGER, body: { answer: 'Resposta' },
  });
  assert.equal(denied.status, 404);

  const answered = await call('/questions/' + QUESTION_ID + '/answer', {
    method: 'POST', user: OWNER, body: { answer: 'Esta é minha resposta.' },
  });
  assert.equal(answered.status, 200);
  assert.equal(questions[0].status, 'answered');
  assert.equal(questions[0].answer, 'Esta é minha resposta.');

  const archived = await call('/questions/' + QUESTION_ID + '/archive', { method: 'PATCH', user: OWNER });
  assert.equal(archived.status, 200);
  assert.equal(questions[0].status, 'archived');
});

test('resposta pode ser publicada uma vez como cartão e expira em 24 horas', async () => {
  reset();
  await Question.create({ ownerId: OWNER, text: 'Qual é seu maior sonho?', status: 'new' });
  await call('/questions/' + QUESTION_ID + '/answer', {
    method: 'POST', user: OWNER, body: { answer: 'Conhecer o mundo.' },
  });

  const published = await call('/stories/question/' + QUESTION_ID, {
    method: 'POST', user: OWNER, body: { musicTrackId: MUSIC_TRACK_ID, musicStartSeconds: 3.5 },
  });
  assert.equal(published.status, 201);
  const { story } = await published.json();
  assert.equal(story.type, 'question');
  assert.equal(story.musicTrackId, MUSIC_TRACK_ID);
  assert.equal(story.musicStartSeconds, 3.5);
  assert.equal(story.durationSeconds, 10);
  assert.equal(story.question, 'Qual é seu maior sonho?');
  assert.equal(story.answer, 'Conhecer o mundo.');
  assert.ok(Math.abs(new Date(story.expiresAt).getTime() - Date.now() - 24 * 60 * 60 * 1000) < 5000);
  assert.ok(questions[0].storyId);

  const duplicate = await call('/stories/question/' + QUESTION_ID, { method: 'POST', user: OWNER });
  assert.equal(duplicate.status, 409);
});

test('catálogo e prévia musical exigem sessão e entregam apenas metadados e recorte', async () => {
  reset();
  const unauthenticated = await call('/stories/music/catalog?q=ambient');
  assert.equal(unauthenticated.status, 401);

  const catalog = await call('/stories/music/catalog?q=sample', { user: OWNER });
  assert.equal(catalog.status, 200);
  const data = await catalog.json();
  assert.equal(data.total, 1);
  assert.equal(data.tracks[0].trackId, MUSIC_TRACK_ID);
  assert.equal(data.tracks[0].durationSeconds, 32);
  assert.equal(Object.hasOwn(data.tracks[0], 'audioPath'), false);

  const invalidQuery = await call('/stories/music/catalog?q=' + 'x'.repeat(81), { user: OWNER });
  assert.equal(invalidQuery.status, 400);

  const deniedPreview = await call('/stories/music/' + MUSIC_TRACK_ID + '/preview?start=2');
  assert.equal(deniedPreview.status, 401);
  const preview = await call('/stories/music/' + MUSIC_TRACK_ID + '/preview?start=2', { user: OWNER });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'audio/mpeg');
  assert.equal(preview.headers.get('x-tico-story-duration'), '10');
  assert.equal(await preview.text(), 'fake-10-second-preview');
});

test('Stories guardam apenas o identificador opaco da faixa e rejeitam URLs', async () => {
  reset();
  const published = await call('/stories/text', {
    method: 'POST',
    user: OWNER,
    body: { text: 'Com música', musicTrackId: MUSIC_TRACK_ID, musicStartSeconds: 8.4 },
  });
  assert.equal(published.status, 201);
  const story = (await published.json()).story;
  assert.equal(story.musicTrackId, MUSIC_TRACK_ID);
  assert.equal(story.musicStartSeconds, 8.4);
  assert.equal(story.durationSeconds, 10);
  assert.equal(stories[0].musicTrackId, MUSIC_TRACK_ID);

  const invalid = await call('/stories/text', {
    method: 'POST',
    user: OWNER,
    body: { text: 'Não aceitar URL', musicTrackId: 'https://example.com/audio.mp3' },
  });
  assert.equal(invalid.status, 400);
  const outsideRange = await call('/stories/text', {
    method: 'POST',
    user: OWNER,
    body: { text: 'Trecho inválido', musicTrackId: MUSIC_TRACK_ID, musicStartSeconds: 22.1 },
  });
  assert.equal(outsideRange.status, 400);
  assert.equal(stories.length, 1);
});

test('feed de Stories mostra apenas o proprietário e seguidores aceitos sem bloqueio', async () => {
  reset();
  const now = new Date();
  stories.push(
    { _id: STORY_ID, ownerId: OWNER, type: 'text', text: 'Story do proprietário', expiresAt: new Date(now.getTime() + 3600000), createdAt: now },
    { _id: 'cccccccccccccccccccccccc', ownerId: FOLLOWER, type: 'text', text: 'Story do seguidor', expiresAt: new Date(now.getTime() + 3600000), createdAt: now },
    { _id: 'dddddddddddddddddddddddd', ownerId: STRANGER, type: 'text', text: 'Story privado', expiresAt: new Date(now.getTime() + 3600000), createdAt: now },
  );

  const response = await call('/stories/feed', { user: FOLLOWER });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.feed.map(group => group.owner.username), ['follower', 'owner']);
  assert.equal(data.feed.flatMap(group => group.stories).some(story => story.text === 'Story privado'), false);

  blocks.push({ blockerId: FOLLOWER, blockedId: OWNER });
  const blocked = await call('/stories/feed', { user: FOLLOWER });
  assert.deepEqual((await blocked.json()).feed.map(group => group.owner.username), ['follower']);
});

test('feed de Stories resolve o perfil e o avatar do proprietário através do alias PN/LID', async () => {
  reset();
  users.set(OWNER, {
    idWhatsApp: OWNER,
    username: 'owner',
  });
  users.set(OWNER_LID, {
    idWhatsApp: OWNER_LID,
    uid: 'cccccccccccccccccccccccc',
    username: 'owner',
    displayName: 'Felipe Santos',
    avatarUpdatedAt: new Date('2026-12-12T10:00:00.000Z'),
  });
  stories.push({
    _id: STORY_ID,
    ownerId: OWNER_LID,
    type: 'text',
    text: 'Meu Story',
    expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(),
  });

  const response = await call('/stories/feed', { user: OWNER });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.feed.length, 1);
  assert.equal(data.feed[0].owner.isMine, true);
  assert.equal(data.feed[0].owner.name, 'Felipe Santos');
  assert.equal(data.feed[0].owner.username, 'owner');
  assert.equal(data.feed[0].owner.profileId, 'cccccccccccccccccccccccc');
  assert.equal(data.feed[0].owner.avatarVersion, new Date('2026-12-12T10:00:00.000Z').getTime());
});

test('feed combina o nome e o avatar de perfil armazenados em aliases PN/LID', async () => {
  reset();
  users.set(OWNER, {
    idWhatsApp: OWNER,
    username: 'felipe',
  });
  users.set(OWNER_LID, {
    idWhatsApp: OWNER_LID,
    uid: 'ffffffffffffffffffffffff',
    avatarUpdatedAt: new Date('2026-12-12T11:00:00.000Z'),
  });
  stories.push({
    _id: STORY_ID,
    ownerId: OWNER_LID,
    type: 'text',
    text: 'Story de perfil com aliases',
    expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(),
  });

  const response = await call('/stories/feed', { user: OWNER });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.feed.length, 1);
  assert.equal(data.feed[0].owner.isMine, true);
  assert.equal(data.feed[0].owner.name, 'felipe');
  assert.equal(data.feed[0].owner.username, 'felipe');
  assert.equal(data.feed[0].owner.profileId, 'ffffffffffffffffffffffff');
  assert.equal(data.feed[0].owner.avatarVersion, new Date('2026-12-12T11:00:00.000Z').getTime());
});

test('curtidas de Stories alternam, respeitam a visibilidade e aparecem no feed', async () => {
  reset();
  stories.push({
    _id: STORY_ID,
    ownerId: OWNER,
    type: 'text',
    text: 'Story para curtir',
    likes: [],
    expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(),
  });

  const liked = await call('/stories/' + STORY_ID + '/like', { method: 'POST', user: FOLLOWER });
  assert.equal(liked.status, 200);
  assert.deepEqual(await liked.json(), { liked: true, likesCount: 1 });
  assert.equal(stories[0].likes.length, 1);

  const feed = await call('/stories/feed', { user: FOLLOWER });
  const story = (await feed.json()).feed.flatMap(group => group.stories)
    .find(item => item.id === STORY_ID);
  assert.equal(story.likedByMe, true);
  assert.equal(story.likesCount, 1);
  assert.equal(Object.hasOwn(story, 'likes'), false);

  const unliked = await call('/stories/' + STORY_ID + '/like', { method: 'POST', user: FOLLOWER });
  assert.equal(unliked.status, 200);
  assert.deepEqual(await unliked.json(), { liked: false, likesCount: 0 });
  assert.deepEqual(stories[0].likes, []);

  const ownStory = await call('/stories/' + STORY_ID + '/like', { method: 'POST', user: OWNER });
  assert.equal(ownStory.status, 403);
  const stranger = await call('/stories/' + STORY_ID + '/like', { method: 'POST', user: STRANGER });
  assert.equal(stranger.status, 404);
});

test('curtidas de Stories reconhecem a mesma conta pelos aliases PN/LID', async () => {
  reset();
  users.set(OWNER_LID, { idWhatsApp: OWNER_LID, username: 'owner' });
  follows.push({ followerId: OWNER, followingId: FOLLOWER, status: 'accepted' });
  stories.push({
    _id: STORY_ID,
    ownerId: FOLLOWER,
    type: 'text',
    text: 'Story de outro perfil',
    likes: [],
    expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(),
  });

  const likedByLid = await call('/stories/' + STORY_ID + '/like', { method: 'POST', user: OWNER_LID });
  assert.equal(likedByLid.status, 200);
  assert.deepEqual(await likedByLid.json(), { liked: true, likesCount: 1 });
  assert.equal(stories[0].likes[0], [OWNER, OWNER_LID].sort()[0]);

  const feed = await call('/stories/feed', { user: OWNER });
  const story = (await feed.json()).feed.flatMap(group => group.stories)
    .find(item => item.id === STORY_ID);
  assert.equal(story.likedByMe, true);

  const unlikedByPn = await call('/stories/' + STORY_ID + '/like', { method: 'POST', user: OWNER });
  assert.equal(unlikedByPn.status, 200);
  assert.deepEqual(await unlikedByPn.json(), { liked: false, likesCount: 0 });
});

test('denúncia de Story só é aceita de quem pode vê-lo e registra autor, denunciante e motivo', async () => {
  reset();
  stories.push({
    _id: STORY_ID,
    ownerId: OWNER_LID,
    type: 'text',
    text: 'Story denunciável',
    expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(),
  });

  const reportResponse = await call('/stories/' + STORY_ID + '/report', {
    method: 'POST',
    user: FOLLOWER,
    body: { reason: 'spam', details: 'Publicação enganosa.' },
  });
  assert.equal(reportResponse.status, 201);
  assert.deepEqual(reports[0], {
    ownerId: OWNER_LID,
    reporterId: FOLLOWER,
    targetType: 'story',
    storyId: STORY_ID,
    reason: 'spam',
    details: 'Publicação enganosa.',
    status: 'pending',
    _id: 'report-0',
    createdAt: reports[0].createdAt,
  });

  const ownStory = await call('/stories/' + STORY_ID + '/report', {
    method: 'POST',
    user: OWNER,
    body: { reason: 'other' },
  });
  assert.equal(ownStory.status, 403);

  const stranger = await call('/stories/' + STORY_ID + '/report', {
    method: 'POST',
    user: STRANGER,
    body: { reason: 'other' },
  });
  assert.equal(stranger.status, 404);

  const invalidReason = await call('/stories/' + STORY_ID + '/report', {
    method: 'POST',
    user: FOLLOWER,
    body: { reason: 'unknown' },
  });
  assert.equal(invalidReason.status, 400);
  assert.equal(reports.length, 1);
});

test('proprietário pode excluir um Story e a imagem é removida, outros usuários não podem', async () => {
  reset();
  stories.push({
    _id: STORY_ID,
    ownerId: OWNER_LID,
    type: 'photo',
    expiresAt: new Date(Date.now() + 3600000),
  });
  savedImages.set(STORY_ID, { ownerId: OWNER_LID, buffer: Buffer.from('webp') });

  const denied = await call('/stories/' + STORY_ID, { method: 'DELETE', user: FOLLOWER });
  assert.equal(denied.status, 404);
  assert.equal(savedImages.has(STORY_ID), true);

  const deleted = await call('/stories/' + STORY_ID, { method: 'DELETE', user: OWNER });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { deleted: true });
  assert.equal(savedImages.has(STORY_ID), false);
  assert.equal(stories.length, 0);
});

test('imagem de Story é privada para pessoas fora do círculo de seguidores', async () => {
  reset();
  const now = new Date();
  stories.push({ _id: STORY_ID, ownerId: OWNER, type: 'photo', expiresAt: new Date(now.getTime() + 3600000) });
  savedImages.set(STORY_ID, { ownerId: OWNER, buffer: Buffer.from('webp') });

  const publicDenied = await call('/stories/' + STORY_ID + '/image', { user: STRANGER });
  assert.equal(publicDenied.status, 404);

  const followerAllowed = await call('/stories/' + STORY_ID + '/image', { user: FOLLOWER });
  assert.equal(followerAllowed.status, 200);
  assert.equal(followerAllowed.headers.get('content-type'), 'image/webp');
  assert.equal(await followerAllowed.text(), 'webp');
});

test('denúncia de pergunta é registrada e remove a mensagem da caixa ativa', async () => {
  reset();
  await Question.create({ ownerId: OWNER, text: 'Mensagem ofensiva', status: 'new' });
  const response = await call('/questions/' + QUESTION_ID + '/report', {
    method: 'POST', user: OWNER, body: { reason: 'harassment', details: 'Conteúdo abusivo.' },
  });
  assert.equal(response.status, 201);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].status, 'pending');
  assert.equal(questions[0].status, 'archived');
});

test('publicação de texto e foto aceita apenas os formatos definidos pelo TicoBox', async () => {
  reset();
  const textStory = await call('/stories/text', {
    method: 'POST', user: OWNER, body: { text: 'Um texto para meus seguidores.' },
  });
  assert.equal(textStory.status, 201);
  assert.equal((await textStory.json()).story.type, 'text');

  const photo = await fetch(baseUrl + '/stories/photo', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + OWNER,
      'Content-Type': 'image/png',
      'X-TicoBox-Music-Track-Id': MUSIC_TRACK_ID,
      'X-TicoBox-Music-Start-Seconds': '7.2',
    },
    body: Buffer.from('fake-image'),
  });
  assert.equal(photo.status, 201);
  const photoData = await photo.json();
  assert.equal(photoData.story.type, 'photo');
  assert.equal(photoData.story.musicTrackId, MUSIC_TRACK_ID);
  assert.equal(photoData.story.musicStartSeconds, 7.2);
  assert.equal(photoData.story.durationSeconds, 10);
  assert.equal(stories.at(-1).musicTrackId, MUSIC_TRACK_ID);
  assert.equal(savedImages.has(photoData.story.id), true);

  const tooLarge = await fetch(baseUrl + '/stories/photo', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + OWNER, 'Content-Type': 'image/png' },
    body: Buffer.alloc(5 * 1024 * 1024 + 1),
  });
  assert.equal(tooLarge.status, 413);
});

test('configuração de recebimento não pode ser alterada com valores ambíguos', async () => {
  reset();
  const invalid = await call('/settings', { method: 'PATCH', user: OWNER, body: { questionsEnabled: 'false' } });
  assert.equal(invalid.status, 400);
  const disabled = await call('/settings', { method: 'PATCH', user: OWNER, body: { questionsEnabled: false } });
  assert.equal(disabled.status, 200);
  assert.deepEqual(await disabled.json(), { questionsEnabled: false });
});


test('visualizações de Stories são únicas por identidade, não contam o proprietário e respeitam a audiência', async () => {
  reset();
  users.set(OWNER_LID, { idWhatsApp: OWNER_LID, username: 'owner' });
  follows.push({ followerId: OWNER, followingId: FOLLOWER, status: 'accepted' });
  stories.push({
    _id: STORY_ID,
    ownerId: FOLLOWER,
    type: 'text',
    text: 'Story com visualizações',
    views: [],
    expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(),
  });

  const first = await call('/stories/' + STORY_ID + '/view', { method: 'POST', user: OWNER });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { recorded: true, viewsCount: 1 });

  const repeatedAlias = await call('/stories/' + STORY_ID + '/view', { method: 'POST', user: OWNER_LID });
  assert.equal(repeatedAlias.status, 200);
  assert.deepEqual(await repeatedAlias.json(), { recorded: false, viewsCount: 1 });
  assert.equal(stories[0].views.length, 1);

  const ownerView = await call('/stories/' + STORY_ID + '/view', { method: 'POST', user: FOLLOWER });
  assert.equal(ownerView.status, 200);
  assert.equal((await ownerView.json()).recorded, false);
  assert.equal(stories[0].views.length, 1);

  const stranger = await call('/stories/' + STORY_ID + '/view', { method: 'POST', user: STRANGER });
  assert.equal(stranger.status, 404);
  assert.equal(stories[0].views.length, 1);
});

test('atividade do Story mostra espectadores e curtidas apenas ao proprietário', async () => {
  reset();
  stories.push({
    _id: STORY_ID,
    ownerId: OWNER_LID,
    type: 'text',
    text: 'Story com atividade privada',
    views: [FOLLOWER, STRANGER, OWNER_LID],
    likes: [FOLLOWER],
    expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(),
  });

  const response = await call('/stories/' + STORY_ID + '/insights', { user: OWNER });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.viewsCount, 2);
  assert.equal(data.likesCount, 1);
  assert.deepEqual(data.viewers.map(person => [person.username, person.liked]), [
    ['follower', true],
    ['stranger', false],
  ]);
  assert.equal(Object.hasOwn(data.viewers[0], 'idWhatsApp'), false);

  const followerDenied = await call('/stories/' + STORY_ID + '/insights', { user: FOLLOWER });
  assert.equal(followerDenied.status, 403);
  const strangerDenied = await call('/stories/' + STORY_ID + '/insights', { user: STRANGER });
  assert.equal(strangerDenied.status, 403);
});


test('comentÃ¡rios de Story respeitam a audiÃªncia, permitem respostas planas e menÃ§Ãµes', async () => {
  reset();
  stories.push({
    _id: STORY_ID, ownerId: OWNER, type: 'text', text: 'Story com comentÃ¡rios',
    likes: [], views: [], comments: [], expiresAt: new Date(Date.now() + 3600000), createdAt: new Date(),
  });
  const visible = await call('/stories/' + STORY_ID + '/comments', { user: FOLLOWER });
  assert.equal(visible.status, 200);
  assert.deepEqual((await visible.json()).comments, []);
  const denied = await call('/stories/' + STORY_ID + '/comments', { user: STRANGER });
  assert.equal(denied.status, 404);

  const created = await call('/stories/' + STORY_ID + '/comments', {
    method: 'POST', user: FOLLOWER, body: { text: 'Muito bom, @owner!' },
  });
  assert.equal(created.status, 201);
  const first = await created.json();
  assert.equal(first.comment.text, 'Muito bom, @owner!');
  assert.equal(first.comment.author.username, 'follower');
  assert.equal(first.comment.parentId, null);
  assert.equal(first.commentsCount, 1);

  const reply = await call('/stories/' + STORY_ID + '/comments', {
    method: 'POST', user: OWNER, body: { text: 'Obrigado!', parentId: first.comment.id },
  });
  assert.equal(reply.status, 201);
  const second = await reply.json();
  assert.equal(second.comment.parentId, first.comment.id);

  const replyToReply = await call('/stories/' + STORY_ID + '/comments', {
    method: 'POST', user: FOLLOWER, body: { text: 'Disponha', parentId: second.comment.id },
  });
  assert.equal(replyToReply.status, 201);
  const third = await replyToReply.json();
  assert.equal(third.comment.parentId, first.comment.id);
  assert.equal(third.commentsCount, 3);

  const tooLong = await call('/stories/' + STORY_ID + '/comments', {
    method: 'POST', user: FOLLOWER, body: { text: 'x'.repeat(61) },
  });
  assert.equal(tooLong.status, 400);
  const refreshed = await call('/stories/' + STORY_ID + '/comments', { user: FOLLOWER });
  assert.equal((await refreshed.json()).comments.length, 3);
});

test('comentários escolhem o perfil público completo quando há registos PN/LID duplicados', async () => {
  reset();
  users.set(OWNER_LID, {
    idWhatsApp: OWNER_LID,
    displayName: 'FE',
  });
  stories.push({
    _id: STORY_ID, ownerId: OWNER, type: 'text', text: 'Story com identidades associadas',
    likes: [], views: [], comments: [], expiresAt: new Date(Date.now() + 3600000), createdAt: new Date(),
  });

  const created = await call('/stories/' + STORY_ID + '/comments', {
    method: 'POST', user: OWNER, body: { text: 'Minha foto deve aparecer.' },
  });
  assert.equal(created.status, 201);
  const first = await created.json();
  assert.equal(first.comment.author.username, 'owner');
  assert.equal(first.comment.author.profileId, 'cccccccccccccccccccccccc');

  const refreshed = await call('/stories/' + STORY_ID + '/comments', { user: OWNER });
  assert.equal(refreshed.status, 200);
  const listed = await refreshed.json();
  assert.equal(listed.comments[0].author.profileId, 'cccccccccccccccccccccccc');
});
test('comentÃ¡rios de Story sÃ³ podem ser excluÃ­dos pelo autor ou pelo proprietÃ¡rio', async () => {
  reset();
  stories.push({
    _id: STORY_ID, ownerId: OWNER, type: 'text', text: 'Story', comments: [],
    expiresAt: new Date(Date.now() + 3600000), createdAt: new Date(),
  });
  const created = await call('/stories/' + STORY_ID + '/comments', {
    method: 'POST', user: FOLLOWER, body: { text: 'ComentÃ¡rio' },
  });
  const { comment } = await created.json();

  const forbidden = await call('/stories/' + STORY_ID + '/comments/' + comment.id, {
    method: 'DELETE', user: STRANGER,
  });
  assert.equal(forbidden.status, 404);
  const removed = await call('/stories/' + STORY_ID + '/comments/' + comment.id, {
    method: 'DELETE', user: OWNER,
  });
  assert.equal(removed.status, 200);
  assert.equal(stories[0].comments.length, 0);
});