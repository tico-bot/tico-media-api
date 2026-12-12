'use strict';

require('dotenv').config();

const { MongoClient } = require('mongodb');
const { loadConfig } = require('./config');
const { createAvatarStore } = require('./services/avatar-store');
const { ensureProfileViewIndexes } = require('./routes/profile-views');
const { createApp } = require('./app');

async function start() {
  const config = loadConfig();
  let primaryClient;
  let socialClient;
  let server;

  try {
    primaryClient = new MongoClient(config.mongoUri, {
      serverSelectionTimeoutMS: 15000,
      maxPoolSize: 8,
      minPoolSize: 0,
    });
    await primaryClient.connect();

    socialClient = new MongoClient(config.socialMongoUri, {
      serverSelectionTimeoutMS: 15000,
      maxPoolSize: 8,
      minPoolSize: 0,
    });
    await socialClient.connect();

    const primaryDb = primaryClient.db();
    const socialDb = socialClient.db('social_tico');
    const usersCollection = primaryDb.collection('usuarios');
    const avatarStore = createAvatarStore(socialDb);
    const profileViewsCollection = primaryDb.collection('profileviews');
    const followsCollection = primaryDb.collection('follows');
    const userBlocksCollection = primaryDb.collection('userblocks');
    const identityMappingsCollection = primaryDb.collection('lidmappings');
    await ensureProfileViewIndexes(profileViewsCollection);
    const app = createApp({
      usersCollection,
      avatarStore,
      profileViewsCollection,
      followsCollection,
      userBlocksCollection,
      identityMappingsCollection,
      config,
    });

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(config.port, '0.0.0.0', () => resolve(instance));
      instance.once('error', reject);
    });

    console.log('[Tico Media API] Serviço iniciado na porta ' + config.port + '.');

    let shuttingDown = false;
    async function shutdown(signal) {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log('[Tico Media API] Encerramento solicitado (' + signal + ').');

      await new Promise(resolve => server.close(resolve));
      await Promise.allSettled([
        primaryClient.close(),
        socialClient.close(),
      ]);
    }

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    return server;
  } catch (error) {
    await Promise.allSettled([
      primaryClient?.close(),
      socialClient?.close(),
    ].filter(Boolean));
    throw error;
  }
}

if (require.main === module) {
  start().catch(error => {
    console.error('[Tico Media API] Falha ao iniciar:', error?.name || 'Erro de inicialização');
    process.exitCode = 1;
  });
}

module.exports = { start };
