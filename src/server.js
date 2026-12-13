'use strict';

require('dotenv').config();

const mongoose = require('mongoose');
const { loadConfig } = require('./config');
const { validateEnvironment } = require('./site-api/config/env');
const { createApp: createSiteApp } = require('./site-api/app');
const {
  ensureProfileViewIndexes: ensureSiteProfileViewIndexes,
  migrateProfileViewHistoryDefault,
} = require('./site-api/services/profile-view-startup');
const profileAvatarStore = require('./site-api/services/profile-avatar-store');
const { createAvatarStore } = require('./services/avatar-store');
const { createApp } = require('./app');
const { ensureProfileViewIndexes } = require('./routes/profile-views');

async function start() {
  const config = loadConfig();
  validateEnvironment(process.env);
  let socialConnection;
  let server;

  try {
    // O Mongoose serve as rotas do antigo Site API e fornece a mesma conexão
    // às coleções nativas usadas pelos endpoints de mídia.
    await mongoose.connect(config.mongoUri, {
      serverSelectionTimeoutMS: 15000,
      maxPoolSize: 12,
      minPoolSize: 0,
    });

    socialConnection = mongoose.createConnection(config.socialMongoUri, {
      dbName: 'social_tico',
      serverSelectionTimeoutMS: 15000,
      maxPoolSize: 12,
      minPoolSize: 0,
    });
    await socialConnection.asPromise();
    profileAvatarStore.useExternalConnection(socialConnection);

    const primaryDb = mongoose.connection.db;
    const socialDb = socialConnection.db;
    const usersCollection = primaryDb.collection('usuarios');
    const profileViewsCollections = {
      profileViewsCollection: primaryDb.collection('profileviews'),
      userBlocksCollection: primaryDb.collection('userblocks'),
      followsCollection: primaryDb.collection('follows'),
      lidMappingsCollection: primaryDb.collection('lidmappings'),
    };
    await ensureProfileViewIndexes(profileViewsCollections.profileViewsCollection);
    await ensureSiteProfileViewIndexes();
    const viewHistoryMigration = await migrateProfileViewHistoryDefault();
    if (viewHistoryMigration.applied) {
      console.log('[Tico Media API] Histórico de visitas ativado por padrão em ' + viewHistoryMigration.modifiedCount + ' contas existentes.');
    }

    const avatarStore = createAvatarStore(socialDb);
    const siteApp = createSiteApp(process.env);
    const app = createApp({ usersCollection, avatarStore, profileViewsCollections, config, siteApp });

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
        profileAvatarStore.close(),
        socialConnection.close(),
        mongoose.disconnect(),
      ]);
    }

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    return server;
  } catch (error) {
    await Promise.allSettled([
      profileAvatarStore.close(),
      socialConnection?.close(),
      mongoose.disconnect(),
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
