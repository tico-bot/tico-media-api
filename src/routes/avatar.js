'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');

const PROFILE_ID = /^[a-f0-9]{24}$/i;
const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 1024 * 1024;

function createAuthMiddleware({ usersCollection, jwtSecret }) {
  return async function authenticate(req, res, next) {
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Token ausente.' });

    let payload;
    try {
      payload = jwt.verify(token, jwtSecret);
    } catch {
      return res.status(401).json({ error: 'Token inválido ou expirado.' });
    }

    if (typeof payload.idWhatsApp !== 'string' || !payload.idWhatsApp.trim()) {
      return res.status(401).json({ error: 'Sessão inválida.' });
    }

    try {
      const account = await usersCollection.findOne(
        { idWhatsApp: payload.idWhatsApp },
        { projection: { idWhatsApp: 1, uid: 1, username: 1, passwordHash: 1, tokenVersion: 1 } },
      );

      if (!account || Number(payload.tokenVersion || 0) !== Number(account.tokenVersion || 0)) {
        return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.' });
      }
      if (payload.tokenType !== 'profile' && (!account.username || !account.passwordHash)) {
        return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.' });
      }
      if (!PROFILE_ID.test(String(account.uid || ''))) {
        return res.status(409).json({ error: 'Este perfil ainda não possui um identificador público válido.' });
      }

      req.ticoAccount = {
        idWhatsApp: account.idWhatsApp,
        profileId: String(account.uid).toLowerCase(),
        tokenType: payload.tokenType || null,
      };
      return next();
    } catch (error) {
      console.error('[Tico Media API] Falha ao validar sessão:', error?.name || 'Erro');
      return res.status(503).json({ error: 'Autenticação temporariamente indisponível.' });
    }
  };
}

function createAvatarRouter({ usersCollection, avatarStore, jwtSecret }) {
  if (!usersCollection || !avatarStore || !jwtSecret) {
    throw new TypeError('usersCollection, avatarStore e jwtSecret são obrigatórios.');
  }

  const router = express.Router();
  const authenticate = createAuthMiddleware({ usersCollection, jwtSecret });
  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas tentativas de envio. Tente novamente mais tarde.' },
  });

  router.get('/user/avatar/:profileId', async (req, res) => {
    const profileId = String(req.params.profileId || '').toLowerCase();
    if (!PROFILE_ID.test(profileId)) {
      return res.status(400).json({ error: 'Identificador de perfil inválido.' });
    }

    try {
      const user = await usersCollection.findOne(
        { uid: profileId },
        { projection: { _id: 1 } },
      );
      if (!user) {
        res.setHeader('Cache-Control', 'no-store');
        return res.sendStatus(404);
      }

      const avatar = await avatarStore.get(profileId);
      if (!avatar?.data?.length) {
        res.setHeader('Cache-Control', 'no-store');
        return res.sendStatus(404);
      }

      res.setHeader('Content-Type', avatar.contentType || 'image/webp');
      res.setHeader('Content-Length', String(avatar.data.length));
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline');
      if (avatar.updatedAt) {
        res.setHeader('Last-Modified', new Date(avatar.updatedAt).toUTCString());
      }
      return res.status(200).send(avatar.data);
    } catch (error) {
      console.error('[Tico Media API] Falha ao ler avatar:', error?.name || 'Erro');
      return res.status(503).json({ error: 'As fotos de perfil estão temporariamente indisponíveis.' });
    }
  });

  router.put('/user/avatar', uploadLimiter, authenticate, express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp'],
    limit: MAX_INPUT_BYTES,
  }), async (req, res) => {
    const contentType = String(req.headers['content-type'] || '')
      .split(';')[0].trim().toLowerCase();

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
      return res.status(415).json({ error: 'Envie uma imagem JPEG, PNG ou WebP.' });
    }
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      return res.status(400).json({ error: 'Selecione uma imagem antes de enviar.' });
    }
    if (req.body.length > MAX_INPUT_BYTES) {
      return res.status(413).json({ error: 'A imagem excede o limite de 8 MB.' });
    }

    try {
      let optimized;
      try {
        optimized = await sharp(req.body, {
          limitInputPixels: 20000000,
          failOn: 'error',
        })
          .rotate()
          .resize(512, 512, { fit: 'cover', withoutEnlargement: true })
          .webp({ quality: 86, effort: 4 })
          .toBuffer();
      } catch {
        return res.status(400).json({ error: 'O arquivo enviado não é uma imagem válida.' });
      }

      if (optimized.length > MAX_OUTPUT_BYTES) {
        return res.status(413).json({ error: 'A imagem otimizada excedeu o limite permitido.' });
      }

      await avatarStore.save(req.ticoAccount.profileId, optimized, 'image/webp');
      const version = Date.now();
      await usersCollection.updateOne(
        { idWhatsApp: req.ticoAccount.idWhatsApp },
        { $set: { avatarUpdatedAt: new Date(version) } },
      );

      return res.json({
        ok: true,
        profileId: req.ticoAccount.profileId,
        version,
      });
    } catch (error) {
      console.error('[Tico Media API] Falha ao salvar avatar:', error?.name || 'Erro');
      return res.status(503).json({ error: 'Não foi possível salvar sua foto no Social-Tico.' });
    }
  });

  router.delete('/user/avatar', authenticate, async (req, res) => {
    try {
      await avatarStore.remove(req.ticoAccount.profileId);
      await usersCollection.updateOne(
        { idWhatsApp: req.ticoAccount.idWhatsApp },
        { $set: { avatarUpdatedAt: new Date() } },
      );
      return res.json({ ok: true, profileId: req.ticoAccount.profileId });
    } catch (error) {
      console.error('[Tico Media API] Falha ao remover avatar:', error?.name || 'Erro');
      return res.status(503).json({ error: 'Não foi possível remover sua foto.' });
    }
  });

  return router;
}

module.exports = { createAvatarRouter, createAuthMiddleware, PROFILE_ID };
