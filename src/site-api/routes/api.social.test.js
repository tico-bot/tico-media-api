'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'social-profile-route-test-secret-2026';
process.env.ADMIN_KEY = 'social-admin-test-key';
process.env.CONTAS_KEY = 'social-contas-test-key';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../models/Usuario');
const Follow = require('../models/Follow');
const UserBlock = require('../models/UserBlock');
const SocialReport = require('../models/SocialReport');
const Note = require('../models/Note');
const NoteReply = require('../models/NoteReply');
const NoteLike = require('../models/NoteLike');
const Notification = require('../models/Notification');
const LidMapping = require('../models/LidMapping');
const apiRouter = require('./api');

const aliceId = '5511999999991@s.whatsapp.net';
const bobId = '5511999999992@s.whatsapp.net';
const alice = {
  idWhatsApp: aliceId, uid: 'aaaaaaaaaaaaaaaaaaaaaaaa', username: 'alice', displayName: 'Alice Silva',
  nome: 'Alice', bio: 'Gosto de música.', profilePrivate: false,
  avatarUpdatedAt: new Date('2026-12-12T10:00:00.000Z'),
  tokenVersion: 0, passwordHash: 'hash', level: 8, xp: 620, mensagens: 91,
};
const bob = {
  idWhatsApp: bobId, uid: 'bbbbbbbbbbbbbbbbbbbbbbbb', username: 'bob', displayName: 'Bob Costa',
  nome: 'Bob', bio: 'Perfil privado de teste.', profilePrivate: true,
  tokenVersion: 0, passwordHash: 'hash', level: 12, xp: 1450, mensagens: 230,
};
let users;
let follows;
let notifications;
let lidMappings;
let userBlocks;
let reports;
let notes;
let noteReplies;
let noteLikes;
let server;
let baseUrl;

const originals = {
  usuarioFindOne: Usuario.findOne,
  usuarioFind: Usuario.find,
  lidMappingFind: LidMapping.find,
  usuarioFindOneAndUpdate: Usuario.findOneAndUpdate,
  followFindOne: Follow.findOne,
  followFind: Follow.find,
  followFindOneAndUpdate: Follow.findOneAndUpdate,
  followCountDocuments: Follow.countDocuments,
  followDeleteOne: Follow.deleteOne,
  followUpdateOne: Follow.updateOne,
  notificationCreate: Notification.create,
  notificationFind: Notification.find,
  notificationCountDocuments: Notification.countDocuments,
  notificationUpdateMany: Notification.updateMany,
  userBlockFindOne: UserBlock.findOne,
  userBlockFindOneAndUpdate: UserBlock.findOneAndUpdate,
  userBlockDeleteOne: UserBlock.deleteOne,
  socialReportCreate: SocialReport.create,
  noteFind: Note.find,
  noteFindOne: Note.findOne,
  noteFindOneAndUpdate: Note.findOneAndUpdate,
  noteDeleteOne: Note.deleteOne,
  noteReplyFind: NoteReply.find,
  noteReplyCreate: NoteReply.create,
  noteLikeFind: NoteLike.find,
  noteLikeFindOne: NoteLike.findOne,
  noteLikeCreate: NoteLike.create,
  noteLikeDeleteOne: NoteLike.deleteOne,
  noteLikeCountDocuments: NoteLike.countDocuments,
};

function query(value) {
  return {
    select() { return this; },
    sort() { return this; },
    limit() { return this; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
}

function matches(record, filter) {
  return Object.entries(filter || {}).every(([key, value]) => {
    if (value && typeof value === 'object' && '$in' in value) {
      return Array.isArray(record[key])
        ? record[key].some(item => value.$in.includes(item))
        : value.$in.includes(record[key]);
    }
    if (value && typeof value === 'object' && '$gt' in value) return new Date(record[key]).getTime() > new Date(value.$gt).getTime();
    if (Array.isArray(record[key])) return record[key].includes(value);
    return record[key] === value;
  });
}

function reset() {
  users = new Map([
    [aliceId, { ...alice }],
    [bobId, { ...bob }],
  ]);
  follows = [];
  notifications = [];
  lidMappings = [];
  userBlocks = [];
  reports = [];
  notes = [];
  noteReplies = [];
  noteLikes = [];
}

Usuario.findOne = filter => {
  let found = null;
  if (typeof filter?.idWhatsApp === 'string') found = users.get(filter.idWhatsApp) || null;
  if (typeof filter?.username === 'string') {
    found = [...users.values()].find(user => user.username === filter.username) || null;
  }
  if (typeof filter?.uid === 'string') {
    found = [...users.values()].find(user => user.uid === filter.uid) || null;
  }
  return query(found ? { ...found } : null);
};

Usuario.find = filter => {
  let result = [...users.values()];
  const ids = filter?.idWhatsApp?.$in;
  if (Array.isArray(ids)) result = result.filter(user => ids.includes(user.idWhatsApp));
  if (Array.isArray(filter?.$or)) {
    result = result.filter(user => filter.$or.some(clause =>
      Object.entries(clause).every(([field, expected]) => (
        expected instanceof RegExp
          ? expected.test(String(user[field] || ''))
          : user[field] === expected
      ))
    ));
  }
  return query(result.map(user => ({ ...user })));
};

LidMapping.find = filter => {
  const clauses = Array.isArray(filter?.$or) ? filter.$or : [filter || {}];
  const result = lidMappings.filter(mapping => clauses.some(clause =>
    Object.entries(clause).every(([field, expected]) => (
      expected && typeof expected === 'object' && '$in' in expected
        ? expected.$in.includes(mapping[field])
        : mapping[field] === expected
    ))
  ));
  return query(result.map(mapping => ({ ...mapping })));
};

Usuario.findOneAndUpdate = (filter, update) => {
  const found = users.get(filter.idWhatsApp);
  if (found) Object.assign(found, update.$set || {});
  return query(found ? { ...found } : null);
};

Follow.findOne = filter => query(follows.find(record => matches(record, filter)) || null);
Follow.find = filter => query(follows.filter(record => matches(record, filter)).map(record => ({ ...record })));
Follow.countDocuments = async filter => follows.filter(record => matches(record, filter)).length;
Follow.findOneAndUpdate = (filter, update) => {
  let record = follows.find(item => matches(item, filter));
  if (!record && update.$setOnInsert) {
    record = { ...update.$setOnInsert, status: 'accepted' };
    follows.push(record);
  }
  if (record) Object.assign(record, update.$set || {});
  return query(record ? { ...record } : null);
};
Follow.deleteOne = async filter => {
  const index = follows.findIndex(record => matches(record, filter));
  if (index < 0) return { deletedCount: 0 };
  follows.splice(index, 1);
  return { deletedCount: 1 };
};
Follow.updateOne = async (filter, update) => {
  const record = follows.find(item => matches(item, filter));
  if (!record) return { modifiedCount: 0 };
  Object.assign(record, update.$set || {});
  return { modifiedCount: 1 };
};

UserBlock.findOne = filter => query(userBlocks.find(record => matches(record, filter)) || null);
UserBlock.findOneAndUpdate = (filter, update) => {
  let record = userBlocks.find(item => matches(item, filter));
  if (!record && update.$setOnInsert) { record = { ...update.$setOnInsert }; userBlocks.push(record); }
  return query(record ? { ...record } : null);
};
UserBlock.deleteOne = async filter => {
  const index = userBlocks.findIndex(record => matches(record, filter));
  if (index < 0) return { deletedCount: 0 };
  userBlocks.splice(index, 1);
  return { deletedCount: 1 };
};
Note.find = filter => query(notes.filter(record => matches(record, filter)).map(record => ({ ...record })));
Note.findOne = filter => query(notes.find(record => matches(record, filter)) || null);
Note.findOneAndUpdate = (filter, update) => {
  let record = notes.find(item => matches(item, filter));
  if (!record) {
    record = { _id: 'cccccccccccccccccccccccc', ownerId: filter.ownerId, createdAt: new Date() };
    notes.push(record);
  }
  Object.assign(record, update.$setOnInsert || {}, update.$set || {});
  return query({ ...record });
};
Note.deleteOne = async filter => {
  const index = notes.findIndex(record => matches(record, filter));
  if (index < 0) return { deletedCount: 0 };
  notes.splice(index, 1);
  return { deletedCount: 1 };
};
NoteReply.find = filter => query(noteReplies.filter(record => matches(record, filter)).sort((a, b) => b.createdAt - a.createdAt).map(record => ({ ...record })));
NoteLike.find = filter => query(noteLikes.filter(record => matches(record, filter)).map(record => ({ ...record })));
NoteLike.findOne = filter => query(noteLikes.find(record => matches(record, filter)) || null);
NoteLike.create = async data => {
  if (noteLikes.some(record => matches(record, { noteId: data.noteId, userId: data.userId }))) {
    const error = new Error('duplicate like');
    error.code = 11000;
    throw error;
  }
  const record = { ...data, _id: 'eeeeeeeeeeeeeeeeeeeeeeee', createdAt: new Date() };
  noteLikes.push(record);
  return { ...record };
};
NoteLike.deleteOne = async filter => {
  const index = noteLikes.findIndex(record => matches(record, filter));
  if (index < 0) return { deletedCount: 0 };
  noteLikes.splice(index, 1);
  return { deletedCount: 1 };
};
NoteLike.countDocuments = async filter => noteLikes.filter(record => matches(record, filter)).length;

NoteReply.create = async data => {
  const record = { ...data, _id: 'dddddddddddddddddddddddd', createdAt: new Date() };
  noteReplies.push(record);
  return { ...record };
};

SocialReport.create = async data => {
  const record = { ...data, _id: 'report-' + reports.length, createdAt: new Date() };
  reports.push(record);
  return { ...record };
};
Notification.create = async data => {
  const record = { ...data, _id: 'notification-' + notifications.length, readAt: null, createdAt: new Date() };
  notifications.push(record);
  return { ...record };
};
Notification.find = filter => query(notifications
  .filter(record => matches(record, filter))
  .sort((a, b) => b.createdAt - a.createdAt)
  .map(record => ({ ...record })));
Notification.countDocuments = async filter => notifications.filter(record => matches(record, filter)).length;
Notification.updateMany = async (filter, update) => {
  let modifiedCount = 0;
  for (const record of notifications) {
    if (!matches(record, filter)) continue;
    Object.assign(record, update.$set || {});
    modifiedCount += 1;
  }
  return { modifiedCount };
};
function authToken(idWhatsApp) {
  return jwt.sign({ idWhatsApp, tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '2m' });
}

async function call(path, { method = 'GET', body, user } = {}) {
  return fetch(baseUrl + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(user ? { Authorization: 'Bearer ' + authToken(user) } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test.before(async () => {
  reset();
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port + '/api';
});

test.after(async () => {
  Usuario.findOne = originals.usuarioFindOne;
  Usuario.find = originals.usuarioFind;
  LidMapping.find = originals.lidMappingFind;
  Usuario.findOneAndUpdate = originals.usuarioFindOneAndUpdate;
  Follow.findOne = originals.followFindOne;
  Follow.find = originals.followFind;
  Follow.findOneAndUpdate = originals.followFindOneAndUpdate;
  Follow.countDocuments = originals.followCountDocuments;
  Follow.deleteOne = originals.followDeleteOne;
  Follow.updateOne = originals.followUpdateOne;
  Notification.create = originals.notificationCreate;
  Notification.find = originals.notificationFind;
  Notification.countDocuments = originals.notificationCountDocuments;
  Notification.updateMany = originals.notificationUpdateMany;
  UserBlock.findOne = originals.userBlockFindOne;
  UserBlock.findOneAndUpdate = originals.userBlockFindOneAndUpdate;
  UserBlock.deleteOne = originals.userBlockDeleteOne;
  SocialReport.create = originals.socialReportCreate;
  Note.find = originals.noteFind;
  Note.findOne = originals.noteFindOne;
  Note.findOneAndUpdate = originals.noteFindOneAndUpdate;
  Note.deleteOne = originals.noteDeleteOne;
  NoteReply.find = originals.noteReplyFind;
  NoteReply.create = originals.noteReplyCreate;
  NoteLike.find = originals.noteLikeFind;
  NoteLike.findOne = originals.noteLikeFindOne;
  NoteLike.create = originals.noteLikeCreate;
  NoteLike.deleteOne = originals.noteLikeDeleteOne;
  NoteLike.countDocuments = originals.noteLikeCountDocuments;
  if (server) await new Promise(resolve => server.close(resolve));
});

test('public profile exposes safe social fields without phone or account credentials', async () => {
  reset();
  const response = await call('/user/profile/alice');
  assert.equal(response.status, 200);
  const { profile } = await response.json();
  assert.equal(profile.username, 'alice');
  assert.equal(profile.name, 'Alice Silva');
  assert.equal(profile.bio, 'Gosto de música.');
  assert.equal(profile.locked, false);
  assert.equal(profile.avatarVersion, new Date('2026-12-12T10:00:00.000Z').getTime());
  assert.equal(profile.stats.level, 8);
  assert.equal(Object.hasOwn(profile, 'telefone'), false);
  assert.equal(Object.hasOwn(profile, 'idWhatsApp'), false);
});

test('profile search returns safe public identifiers and includes private accounts without exposing private data', async () => {
  reset();
  const response = await call('/user/search?q=ALICE');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.total, 1);
  assert.equal(data.profiles[0].username, 'alice');
  assert.equal(data.profiles[0].profileId, 'aaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(data.profiles[0].avatarVersion, new Date('2026-12-12T10:00:00.000Z').getTime());
  assert.equal(data.profiles[0].name, 'Alice Silva');
  assert.equal(Object.hasOwn(data.profiles[0], 'idWhatsApp'), false);
  assert.equal(Object.hasOwn(data.profiles[0], 'telefone'), false);

  const privateSearch = await call('/user/search?q=@bob');
  const privateProfile = (await privateSearch.json()).profiles[0];
  assert.equal(privateProfile.username, 'bob');
  assert.equal(privateProfile.profilePrivate, true);
  assert.equal(Object.hasOwn(privateProfile, 'bio'), false);
});

test('profile search ignores short queries and escapes regular-expression characters', async () => {
  reset();
  const short = await call('/user/search?q=a');
  assert.deepEqual(await short.json(), { profiles: [], total: 0 });
  const escaped = await call('/user/search?q=%5B%5B');
  assert.deepEqual(await escaped.json(), { profiles: [], total: 0 });
});

test('profile search consolidates PN/LID aliases without merging different people with the same name', async () => {
  reset();
  const aliceLid = '123456789012345@lid';
  const anotherPerson = {
    idWhatsApp: '5511888888888@s.whatsapp.net',
    uid: 'dddddddddddddddddddddddd',
    username: 'charlie',
    displayName: 'Alice Silva',
    nome: 'Alice',
    bio: null,
    profilePrivate: false,
  };

  users.set(aliceLid, {
    ...alice,
    idWhatsApp: aliceLid,
    uid: 'cccccccccccccccccccccccc',
    username: undefined,
    displayName: 'Alice Silva',
    bio: null,
    passwordHash: null,
  });
  users.set(anotherPerson.idWhatsApp, anotherPerson);
  lidMappings.push({ lid: aliceLid, pn: aliceId });

  const response = await call('/user/search?q=Alice');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.total, 2, 'os dois registros Alice PN/LID devem virar um só, mas Charlie continua visível');
  assert.deepEqual(data.profiles.map(profile => profile.username).sort(), ['alice', 'charlie']);
  const aliceProfile = data.profiles.find(profile => profile.username === 'alice');
  assert.equal(aliceProfile.profileId, 'aaaaaaaaaaaaaaaaaaaaaaaa', 'a busca deve preservar o perfil social com login');
});

test('a participant profile can be opened by its opaque public ID without exposing the WhatsApp identity', async () => {
  reset();
  const response = await call('/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(response.status, 200);
  const profile = (await response.json()).profile;
  assert.equal(profile.username, 'alice');
  assert.equal(profile.profileId, 'aaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(Object.hasOwn(profile, 'idWhatsApp'), false);
});
test('private profile keeps extended information locked for anonymous visitors', async () => {
  reset();
  const response = await call('/user/profile/bob');
  assert.equal(response.status, 200);
  const { profile } = await response.json();
  assert.equal(profile.profilePrivate, true);
  assert.equal(profile.locked, true);
  assert.equal(profile.stats, null);
  assert.equal(profile.followStatus, 'none');
});

test('following a private profile creates a pending request and does not reveal its details', async () => {
  reset();
  const response = await call('/user/follow/bob', { method: 'POST', user: aliceId });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'pending' });
  assert.equal(follows.length, 1);
  assert.equal(follows[0].status, 'pending');

  const privateView = await call('/user/profile/bob', { user: aliceId });
  assert.equal((await privateView.json()).profile.locked, true);
});

test('profile owner sees pending requests and can approve them to unlock the private profile', async () => {
  reset();
  follows.push({ followerId: aliceId, followingId: bobId, status: 'pending' });

  const requests = await call('/user/follow-requests', { user: bobId });
  assert.equal(requests.status, 200);
  assert.deepEqual((await requests.json()).requests, [{ username: 'alice', profileId: 'aaaaaaaaaaaaaaaaaaaaaaaa', avatarVersion: new Date('2026-12-12T10:00:00.000Z').getTime(), name: 'Alice Silva' }]);

  const accepted = await call('/user/follow-requests/aaaaaaaaaaaaaaaaaaaaaaaa', {
    method: 'PATCH', user: bobId, body: { action: 'accept' },
  });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { status: 'accepted' });
  assert.equal(follows[0].status, 'accepted');

  const privateView = await call('/user/profile/bob', { user: aliceId });
  const profile = (await privateView.json()).profile;
  assert.equal(profile.locked, false);
  assert.equal(profile.followStatus, 'accepted');
  assert.equal(profile.stats.level, 12);
});

test('profile owner can reject a pending request and the requester can cancel it', async () => {
  reset();
  follows.push({ followerId: aliceId, followingId: bobId, status: 'pending' });
  const rejected = await call('/user/follow-requests/aaaaaaaaaaaaaaaaaaaaaaaa', {
    method: 'PATCH', user: bobId, body: { action: 'reject' },
  });
  assert.equal(rejected.status, 200);
  assert.equal(follows.length, 0);

  await call('/user/follow/bob', { method: 'POST', user: aliceId });
  const canceled = await call('/user/follow/bob', { method: 'DELETE', user: aliceId });
  assert.equal(canceled.status, 200);
  assert.deepEqual(await canceled.json(), { status: 'none' });
  assert.equal(follows.length, 0);
});

test('public accounts are followed immediately and profile privacy can be changed only by the owner', async () => {
  reset();
  const followed = await call('/user/follow/alice', { method: 'POST', user: bobId });
  assert.equal(followed.status, 200);
  assert.deepEqual(await followed.json(), { status: 'following' });
  assert.equal(follows[0].status, 'accepted');
  const privacy = await call('/user/profile-privacy', {
    method: 'PATCH', user: bobId, body: { profilePrivate: true },
  });
  assert.equal(privacy.status, 200);
  assert.deepEqual(await privacy.json(), { profilePrivate: true });
  assert.equal(users.get(bobId).profilePrivate, true);

  const forbidden = await call('/user/profile-privacy', {
    method: 'PATCH', user: aliceId, body: { profilePrivate: true },
  });
  assert.equal(forbidden.status, 200, 'the authenticated caller updates their own setting');
});

test('public profile can be followed by opaque profile ID', async () => {
  reset();
  const response = await call('/user/follow/aaaaaaaaaaaaaaaaaaaaaaaa', { method: 'POST', user: bobId });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'following' });
  assert.equal(follows[0].followingId, aliceId);
  assert.equal(follows[0].status, 'accepted');
});
test('private connection lists are not disclosed to unapproved viewers', async () => {
  reset();
  const response = await call('/user/profile/bob/connections?type=followers');
  assert.equal(response.status, 403);
});

test('social follow actions require an authenticated account session', async () => {
  reset();
  const response = await call('/user/follow/bob', { method: 'POST' });
  assert.equal(response.status, 401);

  const invalid = await call('/user/profile/not-valid!');
  assert.equal(invalid.status, 400);
});


test('Notas exigem uma conta, validam o texto e não expõem opções de audiência', async () => {
  reset();
  const anonymous = await call('/user/notes/feed');
  assert.equal(anonymous.status, 401);

  const tooLong = await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'x'.repeat(61) },
  });
  assert.equal(tooLong.status, 400);
  const invalidMentions = await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'Olá!', mentions: ['not-a-profile-id'] },
  });
  assert.equal(invalidMentions.status, 400);
  const missingHandle = await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'Olá!', mentions: ['bbbbbbbbbbbbbbbbbbbbbbbb'] },
  });
  assert.equal(missingHandle.status, 400);
  const publicNote = await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'Olá!', visibility: 'mutuals' },
  });
  assert.equal(publicNote.status, 201);
  assert.equal((await publicNote.json()).note.visibility, 'followers');
});

test('Notas expiram em 24 horas e são exibidas automaticamente a todos os seguidores', async () => {
  reset();
  follows.push({ followerId: bobId, followingId: aliceId, status: 'accepted' });
  const created = await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'Estou estudando', visibility: 'mutuals' },
  });
  assert.equal(created.status, 201);
  const note = (await created.json()).note;
  assert.equal(note.text, 'Estou estudando');
  assert.equal(note.visibility, 'followers');
  assert.ok(new Date(note.expiresAt).getTime() > Date.now() + (23 * 60 * 60 * 1000));

  users.get(aliceId).avatarUpdatedAt = new Date('2026-12-12T09:00:00.000Z');
  const ownFeed = await call('/user/notes/feed', { user: aliceId });
  const ownData = await ownFeed.json();
  assert.equal(ownData.viewer.profileId, alice.uid, 'o feed informa o UID do dono para a foto de Sua nota');
  assert.equal(ownData.viewer.avatarVersion, new Date('2026-12-12T09:00:00.000Z').getTime());
  assert.equal(ownData.notes.length, 1, 'o feed do dono deve incluir a própria Nota publicada');
  assert.equal(ownData.notes[0].isMine, true);
  assert.equal(ownData.notes[0].id, note.id);
  assert.equal(ownData.notes[0].text, 'Estou estudando');

  const feed = await call('/user/notes/feed', { user: bobId });
  const visible = (await feed.json()).notes;
  assert.equal(visible.length, 1, 'não é necessário seguir de volta para ver a Nota');
  assert.equal(visible[0].text, 'Estou estudando');
  assert.ok(Number.isFinite(new Date(visible[0].createdAt).getTime()), 'o feed deve incluir o horário de publicação');
  assert.equal(visible[0].username, 'alice');
  assert.equal(visible[0].profileId, alice.uid);
  assert.equal(visible[0].avatarVersion, new Date('2026-12-12T09:00:00.000Z').getTime());
  assert.equal(visible[0].isMine, false);
  assert.equal(Object.hasOwn(visible[0], 'idWhatsApp'), false);

  const replaced = await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'Nova ideia' },
  });
  assert.equal(replaced.status, 201);
  assert.equal(notes.length, 1, 'cada conta mantém apenas uma Nota ativa');
  assert.equal(notes[0].text, 'Nova ideia');
});

test('o feed recupera a Nota do perfil quando a sessão usa o alias PN/LID associado', async () => {
  reset();
  const aliceLidId = '199999999999991@lid';
  users.set(aliceLidId, { ...alice, idWhatsApp: aliceLidId });
  lidMappings.push({ lid: aliceLidId, pn: aliceId });

  const created = await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'Nota salva pelo PN' },
  });
  assert.equal(created.status, 201);

  const feed = await call('/user/notes/feed', { user: aliceLidId });
  assert.equal(feed.status, 200);
  const data = await feed.json();
  assert.equal(data.notes.length, 1);
  assert.equal(data.notes[0].isMine, true);
  assert.equal(data.notes[0].text, 'Nota salva pelo PN');
  assert.equal(data.notes[0].profileId, alice.uid);
});

test('Notas para todos os seguidores continuam ocultas quando há bloqueio', async () => {
  reset();
  follows.push({ followerId: bobId, followingId: aliceId, status: 'accepted' });
  await call('/user/notes', { method: 'POST', user: aliceId, body: { text: 'Bom dia', visibility: 'followers' } });
  let feed = await call('/user/notes/feed', { user: bobId });
  assert.equal((await feed.json()).notes.length, 1);

  userBlocks.push({ blockerId: aliceId, blockedId: bobId });
  feed = await call('/user/notes/feed', { user: bobId });
  assert.deepEqual((await feed.json()).notes, []);
});


test('marcar um perfil numa Nota envia notificação e libera a Nota marcada ao destinatário', async () => {
  reset();
  const created = await call('/user/notes', {
    method: 'POST',
    user: aliceId,
    body: { text: 'Oi @bob, tudo bem?', mentions: ['bbbbbbbbbbbbbbbbbbbbbbbb'] },
  });
  assert.equal(created.status, 201);
  assert.deepEqual(notes[0].mentionedUserIds, [bobId]);
  assert.equal(notes[0].visibility, 'followers');
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].recipientId, bobId);
  assert.equal(notifications[0].actorId, aliceId);
  assert.equal(notifications[0].type, 'note_mention');
  assert.equal(notifications[0].resourceId, 'cccccccccccccccccccccccc');

  const inbox = await call('/user/notifications', { user: bobId });
  assert.equal(inbox.status, 200);
  const notice = (await inbox.json()).notifications[0];
  assert.equal(notice.type, 'note_mention');
  assert.equal(notice.title, 'Você foi marcado em uma Nota');
  assert.equal(notice.action, 'note_mention');
  assert.equal(notice.resourceId, 'cccccccccccccccccccccccc');
  assert.equal(notice.actor.username, 'alice');
  assert.match(notice.message, /Alice Silva/);

  const feed = await call('/user/notes/feed', { user: bobId });
  const tagged = (await feed.json()).notes;
  assert.equal(tagged.length, 1, 'a pessoa marcada consegue abrir a Nota mesmo sem seguir o autor');
  assert.equal(tagged[0].text, 'Oi @bob, tudo bem?');
  assert.deepEqual(tagged[0].mentioned, [{
    profileId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    username: 'bob',
    name: 'Bob Costa',
  }]);

  const blocked = await call('/user/block/alice', { method: 'POST', user: bobId });
  assert.equal(blocked.status, 200);
  const afterBlock = await call('/user/notes/feed', { user: bobId });
  assert.deepEqual((await afterBlock.json()).notes, []);
});

test('Note likes are shown to all authorized followers of the Note owner and can be toggled', async () => {
  reset();
  const charlieId = '5511999999993@s.whatsapp.net';
  users.set(charlieId, {
    idWhatsApp: charlieId, uid: 'cccccccccccccccccccccccc', username: 'charlie',
    displayName: 'Charlie Lima', nome: 'Charlie', profilePrivate: false,
    tokenVersion: 0, passwordHash: 'hash',
  });
  follows.push(
    { followerId: bobId, followingId: aliceId, status: 'accepted' },
    { followerId: charlieId, followingId: aliceId, status: 'accepted' },
  );
  await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'Música nova!', visibility: 'followers' },
  });
  const noteId = 'cccccccccccccccccccccccc';

  const liked = await call('/user/notes/' + noteId + '/likes', { method: 'POST', user: bobId });
  assert.equal(liked.status, 200);
  assert.deepEqual(await liked.json(), { liked: true, likesCount: 1 });
  assert.equal(noteLikes.length, 1);
  assert.equal(noteLikes[0].userId, bobId);
  assert.equal(noteLikes[0].noteOwnerId, aliceId);

  const charlieFeed = await call('/user/notes/feed', { user: charlieId });
  assert.equal(charlieFeed.status, 200);
  const charlieNote = (await charlieFeed.json()).notes.find(note => note.id === noteId);
  assert.equal(charlieNote.likesCount, 1);
  assert.equal(charlieNote.likedByMe, false);
  assert.deepEqual(charlieNote.likes, [{
    username: 'bob', profileId: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'Bob Costa',
  }]);
  assert.equal(Object.hasOwn(charlieNote.likes[0], 'idWhatsApp'), false);

  const bobFeed = await call('/user/notes/feed', { user: bobId });
  const bobNote = (await bobFeed.json()).notes.find(note => note.id === noteId);
  assert.equal(bobNote.likedByMe, true);
  assert.equal(bobNote.likes[0].name, 'Bob Costa');

  const unliked = await call('/user/notes/' + noteId + '/likes', { method: 'POST', user: bobId });
  assert.equal(unliked.status, 200);
  assert.deepEqual(await unliked.json(), { liked: false, likesCount: 0 });
  assert.equal(noteLikes.length, 0);
});

test('Note likes exigem seguir ou ter sido marcado e continuam respeitando bloqueios', async () => {
  reset();
  const created = await call('/user/notes', {
    method: 'POST', user: aliceId, body: { text: 'Nota para seguidores' },
  });
  assert.equal(created.status, 201);
  const noteId = 'cccccccccccccccccccccccc';

  const notFollowing = await call('/user/notes/' + noteId + '/likes', { method: 'POST', user: bobId });
  assert.equal(notFollowing.status, 403);

  follows.push({ followerId: bobId, followingId: aliceId, status: 'accepted' });
  const liked = await call('/user/notes/' + noteId + '/likes', { method: 'POST', user: bobId });
  assert.equal(liked.status, 200);
  assert.equal(noteLikes.length, 1);

  userBlocks.push({ blockerId: aliceId, blockedId: bobId });
  const blocked = await call('/user/notes/' + noteId + '/likes', { method: 'POST', user: bobId });
  assert.equal(blocked.status, 403);
  userBlocks.length = 0;

  const self = await call('/user/notes/' + noteId + '/likes', { method: 'POST', user: aliceId });
  assert.equal(self.status, 400);
  const invalid = await call('/user/notes/not-an-id/likes', { method: 'POST', user: bobId });
  assert.equal(invalid.status, 400);
});

test('private Note replies are saved for the owner and generate a social notification', async () => {
  reset();
  follows.push(
    { followerId: bobId, followingId: aliceId, status: 'accepted' },
    { followerId: aliceId, followingId: bobId, status: 'accepted' },
  );
  await call('/user/notes', { method: 'POST', user: aliceId, body: { text: 'Qual música ouvir?', visibility: 'mutuals' } });
  const noteId = 'cccccccccccccccccccccccc';
  const sent = await call('/user/notes/' + noteId + '/replies', {
    method: 'POST', user: bobId, body: { text: 'Escute algo do seu artista favorito.' },
  });
  assert.equal(sent.status, 201);
  assert.equal(noteReplies.length, 1);
  assert.equal(noteReplies[0].noteOwnerId, aliceId);
  assert.equal(notifications.some(item => item.recipientId === aliceId && item.type === 'note_reply'), true);
  const noticeResponse = await call('/user/notifications', { user: aliceId });
  const notice = (await noticeResponse.json()).notifications[0];
  assert.equal(notice.type, 'note_reply');
  assert.equal(notice.title, 'Nova resposta à sua Nota');
  assert.equal(notice.action, 'notes');
  assert.match(notice.message, /Bob Costa/);

  const inbox = await call('/user/notes/replies', { user: aliceId });
  assert.equal(inbox.status, 200);
  const data = await inbox.json();
  assert.equal(data.total, 1);
  assert.equal(data.replies[0].text, 'Escute algo do seu artista favorito.');
  assert.equal(data.replies[0].username, 'bob');

  const privateInbox = await call('/user/notes/replies', { user: bobId });
  assert.equal((await privateInbox.json()).total, 0);
});

test('a Note owner can delete their own Note but cannot delete another account\'s Note', async () => {
  reset();
  await call('/user/notes', { method: 'POST', user: aliceId, body: { text: 'Nota temporária', visibility: 'mutuals' } });
  await call('/user/notes/me', { method: 'DELETE', user: bobId });
  assert.equal(notes.length, 1);
  const deleted = await call('/user/notes/me', { method: 'DELETE', user: aliceId });
  assert.equal(deleted.status, 200);
  assert.equal(notes.length, 0);
});

test('authenticated owner can list their followers and following without exposing WhatsApp IDs', async () => {
  reset();
  follows.push({ followerId: bobId, followingId: aliceId, status: 'accepted' }, { followerId: aliceId, followingId: bobId, status: 'accepted' });
  const followers = await call('/user/social/me/connections?type=followers', { user: aliceId });
  assert.equal(followers.status, 200);
  const followerData = await followers.json();
  assert.deepEqual(followerData.connections, [{ username: 'bob', profileId: 'bbbbbbbbbbbbbbbbbbbbbbbb', avatarVersion: null, name: 'Bob Costa' }]);
  assert.equal(Object.hasOwn(followerData.connections[0], 'idWhatsApp'), false);
  const following = await call('/user/social/me/connections?type=following', { user: aliceId });
  assert.equal(following.status, 200);
  assert.deepEqual((await following.json()).connections, [{ username: 'bob', profileId: 'bbbbbbbbbbbbbbbbbbbbbbbb', avatarVersion: null, name: 'Bob Costa' }]);
  const forbidden = await call('/user/social/me/connections?type=followers');
  assert.equal(forbidden.status, 401);
});

test('blocking removes follows both ways and prevents new follow requests until unblocked', async () => {
  reset();
  follows.push({ followerId: aliceId, followingId: bobId, status: 'accepted' }, { followerId: bobId, followingId: aliceId, status: 'accepted' });
  const blocked = await call('/user/block/bob', { method: 'POST', user: aliceId });
  assert.equal(blocked.status, 200);
  assert.deepEqual(await blocked.json(), { status: 'blocked' });
  assert.equal(userBlocks.length, 1);
  assert.equal(follows.length, 0);
  const profileResponse = await call('/user/profile/bob', { user: aliceId });
  const profile = (await profileResponse.json()).profile;
  assert.equal(profile.blockStatus, 'blocked_by_you');
  assert.equal(profile.locked, true);
  const listResponse = await call('/user/profile/bob/connections?type=followers', { user: aliceId });
  assert.equal(listResponse.status, 403);
  const deniedFollow = await call('/user/follow/bob', { method: 'POST', user: aliceId });
  assert.equal(deniedFollow.status, 403);
  assert.equal(follows.length, 0);
  const unblocked = await call('/user/block/bob', { method: 'DELETE', user: aliceId });
  assert.equal(unblocked.status, 200);
  assert.deepEqual(await unblocked.json(), { status: 'unblocked' });
  assert.equal(userBlocks.length, 0);
  const requested = await call('/user/follow/bob', { method: 'POST', user: aliceId });
  assert.equal(requested.status, 200);
  assert.deepEqual(await requested.json(), { status: 'pending' });
});

test('social report validates reason and persists moderation details', async () => {
  reset();
  const invalid = await call('/user/report/bob', { method: 'POST', user: aliceId, body: { reason: 'unknown', details: 'x' } });
  assert.equal(invalid.status, 400);
  assert.equal(reports.length, 0);
  const response = await call('/user/report/bob', { method: 'POST', user: aliceId, body: { reason: 'spam', details: 'Perfil com links suspeitos.' } });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { status: 'received' });
  assert.equal(reports.length, 1);
  assert.equal(reports[0].reporterId, aliceId);
  assert.equal(reports[0].reportedId, bobId);
  assert.equal(reports[0].reason, 'spam');
  assert.equal(reports[0].status, 'pending');
  const self = await call('/user/report/alice', { method: 'POST', user: aliceId, body: { reason: 'other' } });
  assert.equal(self.status, 400);
});
test('notification inbox records follow requests, approvals and read state without exposing private identifiers', async () => {
  reset();
  const requested = await call('/user/follow/bob', { method: 'POST', user: aliceId });
  assert.equal(requested.status, 200);

  const bobInbox = await call('/user/notifications', { user: bobId });
  assert.equal(bobInbox.status, 200);
  const bobData = await bobInbox.json();
  assert.equal(bobData.unreadCount, 1);
  assert.equal(bobData.notifications[0].type, 'follow_request');
  assert.equal(bobData.notifications[0].actor.name, 'Alice Silva');
  assert.equal(Object.hasOwn(bobData.notifications[0].actor, 'idWhatsApp'), false);
  assert.match(bobData.notifications[0].message, /Alice Silva/);

  const accepted = await call('/user/follow-requests/aaaaaaaaaaaaaaaaaaaaaaaa', {
    method: 'PATCH', user: bobId, body: { action: 'accept' },
  });
  assert.equal(accepted.status, 200);

  const aliceInbox = await call('/user/notifications', { user: aliceId });
  const aliceData = await aliceInbox.json();
  assert.equal(aliceData.notifications[0].type, 'follow_accepted');
  assert.match(aliceData.notifications[0].message, /Bob Costa/);

  const updated = await call('/user/notifications/read', { method: 'PATCH', user: aliceId });
  assert.equal(updated.status, 200);
  assert.deepEqual(await updated.json(), { updated: 1, unreadCount: 0 });
  const refreshed = await call('/user/notifications', { user: aliceId });
  const refreshedData = await refreshed.json();
  assert.equal(refreshedData.unreadCount, 0);
  assert.equal(refreshedData.notifications[0].read, true);

  const ownerInbox = await call('/user/notifications', { user: bobId });
  const ownerData = await ownerInbox.json();
  assert.deepEqual(ownerData.notifications.map(item => item.type), ['new_follower', 'follow_request']);
  assert.equal(ownerData.notifications[0].actor.profileId, alice.uid);
  assert.equal(Object.hasOwn(ownerData.notifications[0].actor, 'idWhatsApp'), false);
});

test('rejecting a private follow request notifies the requester', async () => {
  reset();
  await call('/user/follow/bob', { method: 'POST', user: aliceId });
  const rejected = await call('/user/follow-requests/aaaaaaaaaaaaaaaaaaaaaaaa', {
    method: 'PATCH', user: bobId, body: { action: 'reject' },
  });
  assert.equal(rejected.status, 200);
  const inbox = await call('/user/notifications', { user: aliceId });
  const data = await inbox.json();
  assert.equal(data.notifications[0].type, 'follow_rejected');
  assert.match(data.notifications[0].message, /Bob Costa/);
});

test('PPP match notifications reveal the reciprocal profile while anonymous interest stays private', async () => {
  reset();
  const createdAt = new Date();
  notifications.push(
    {
      recipientId: aliceId,
      actorId: bobId,
      type: 'ppp_match',
      dedupeKey: 'ppp_match:test:alice',
      readAt: null,
      createdAt,
    },
    {
      recipientId: aliceId,
      actorId: null,
      type: 'ppp_interest',
      dedupeKey: 'ppp_interest:test',
      readAt: null,
      createdAt: new Date(createdAt.getTime() - 1000),
    },
  );

  const response = await call('/user/notifications', { user: aliceId });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.unreadCount, 2);

  const match = data.notifications.find(item => item.type === 'ppp_match');
  assert.equal(match.title, 'Novo Match no PPP');
  assert.match(match.message, /Bob Costa/);
  assert.equal(match.actor.username, 'bob');
  assert.equal(match.actor.profileId, 'bbbbbbbbbbbbbbbbbbbbbbbb');
  assert.equal(Object.hasOwn(match.actor, 'idWhatsApp'), false);

  const interest = data.notifications.find(item => item.type === 'ppp_interest');
  assert.equal(interest.title, 'Novo interesse no PPP');
  assert.match(interest.message, /AlguÃ©m demonstrou interesse/);
  assert.equal(interest.actor, null);
  assert.doesNotMatch(interest.message, /Bob Costa|bob/);
});
