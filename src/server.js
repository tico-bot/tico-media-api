'use strict';

require('dotenv').config();

const mongoose = require('mongoose');
const { loadConfig } = require('./config');
const { createAvatarStore } = require('./services/avatar-store');
const { createApp } = require('./app');

async function start() {
  const config = loadConfig();
  let primaryConnection;
  let socialConnection;
  let server;

  try {
    primaryConnection = await mongoose.createConnection(config.mongoUri, {
      serverSelectionTimeoutMS: 15000,
      maxPoolSize: 8,
      minPoolSize: 0,
    }).asPromise();

    socialConnection = await mongoose.createConnection(config.socialMongoUri, {
      dbName: 'social_tico',
      serverSelectionTimeoutMS: 15000,
      maxPoolSize: 8,
      minPoolSize: 0,
    }).asPromise();

    const usersCollection = primaryConnection.collection('usuarios');
    const avatarStore = createAvatarStore(socialConnection.db);
    const app = createApp({ usersCollection, avatarStore, config });
    const port = config.port;

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(port, '0.0.0.0', () => resolve(instance));
      instance.once('error', reject);
    });

    console.log('[Tico Media API] Serviço iniciado na porta ' + port + '.');

    let shuttingDown = false;
    async function shutdown(signal) {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log('[Tico Media API] Encerramento solicitado (' + signal + ').');

      await new Promise(resolve => server.close(resolve));
      await Promise.allSettled([
        primaryConnection?.close(),
        socialConnection?.close(),
      ].filter(Boolean));
      process.exit(0);
    }

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    return server;
  } catch (error) {
    await Promise.allSettled([
      primaryConnection?.close(),
      socialConnection?.close(),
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
