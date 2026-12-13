'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable, Writable } = require('node:stream');
const store = require('./profile-avatar-store');

class FakeGridFSBucket {
  constructor() {
    this.files = [];
    this.sequence = 0;
  }

  openUploadStream(filename, options = {}) {
    const id = 'file-' + (++this.sequence);
    const chunks = [];
    const stream = new Writable({
      write(chunk, encoding, callback) {
        chunks.push(Buffer.from(chunk));
        callback();
      },
      final: callback => {
        this.files.push({
          _id: id,
          filename,
          contentType: options.contentType,
          uploadDate: new Date(),
          data: Buffer.concat(chunks),
        });
        callback();
      },
    });
    stream.id = id;
    return stream;
  }

  find(filter) {
    const cursor = {
      sort: () => cursor,
      toArray: async () => this.files
        .filter(file => filter.filename?.$in
          ? filter.filename.$in.includes(file.filename)
          : file.filename === filter.filename)
        .sort((a, b) => b.uploadDate - a.uploadDate),
    };
    return cursor;
  }

  openDownloadStream(id) {
    const file = this.files.find(item => item._id === id);
    return Readable.from(file ? [file.data] : []);
  }

  async delete(id) {
    this.files = this.files.filter(file => file._id !== id);
  }
}

test('GridFS guarda, substitui, lê e remove a foto de um perfil', async () => {
  const bucket = new FakeGridFSBucket();
  store.setBucketForTests(bucket);
  try {
    await store.save('uid-publico', Buffer.from('primeira-foto'), 'image/webp');
    assert.equal(bucket.files.length, 1);

    const first = await store.get('uid-publico');
    assert.equal(first.contentType, 'image/webp');
    assert.equal(first.data.toString(), 'primeira-foto');

    await store.save('uid-publico', Buffer.from('foto-atualizada'), 'image/webp');
    assert.equal(bucket.files.length, 1);
    const second = await store.get('uid-publico');
    assert.equal(second.data.toString(), 'foto-atualizada');

    assert.equal(await store.remove('uid-publico'), 1);
    assert.equal(await store.get('uid-publico'), null);
    assert.equal(bucket.files.length, 0);
  } finally {
    store.setBucketForTests(null);
  }
});

test('consulta em lote identifica apenas perfis com fotos realmente armazenadas', async () => {
  const bucket = new FakeGridFSBucket();
  store.setBucketForTests(bucket);
  try {
    const first = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const second = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    await store.save(first, Buffer.from('foto-a'), 'image/webp');
    await store.save(second, Buffer.from('foto-b'), 'image/webp');

    const metadata = await store.listMetadata([first, second, 'cccccccccccccccccccccccc', 'invalid']);
    assert.deepEqual([...metadata.keys()].sort(), [first, second]);
    assert.ok(metadata.get(first).updatedAt instanceof Date);
    assert.equal(metadata.get(first).contentType, 'image/webp');
    assert.equal(metadata.has('cccccccccccccccccccccccc'), false);
  } finally {
    store.setBucketForTests(null);
  }
});

test('operações simultâneas no mesmo perfil mantêm apenas uma foto válida', async () => {
  const bucket = new FakeGridFSBucket();
  store.setBucketForTests(bucket);
  try {
    await Promise.all([
      store.save('uid-concorrente', Buffer.from('foto-a')),
      store.save('uid-concorrente', Buffer.from('foto-b')),
      store.save('uid-concorrente', Buffer.from('foto-c')),
    ]);
    assert.equal(bucket.files.length, 1);
    const result = await store.get('uid-concorrente');
    assert.ok(['foto-a', 'foto-b', 'foto-c'].includes(result.data.toString()));
  } finally {
    store.setBucketForTests(null);
  }
});

test('armazenamento exige a variável independente do MongoDB principal', async () => {
  const original = process.env.MONGODB_SOCIAL_URI;
  delete process.env.MONGODB_SOCIAL_URI;
  store.setBucketForTests(null);
  try {
    await assert.rejects(store.get('uid-publico'), error => (
      error.code === 'PROFILE_AVATAR_STORE_UNAVAILABLE'
    ));
  } finally {
    if (original === undefined) delete process.env.MONGODB_SOCIAL_URI;
    else process.env.MONGODB_SOCIAL_URI = original;
  }
});
