'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');

function createTicoBoxPublicRouter({
  modelsOrUnavailable, findPublicUser,
  textoLimpo, profileName, avatarVersion, MAX_QUESTION_LENGTH, env = process.env,
}) {
  const router = express.Router();
  const publicQuestionLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 6,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === 'test',
    message: { error: 'Muitas perguntas enviadas. Aguarde alguns minutos antes de tentar novamente.' },
  });

  router.get('/public/:username', async (req, res) => {
    try {
      const user = await findPublicUser(req.params.username);
      if (!user?.idWhatsApp || !user.username) return res.status(404).json({ error: 'Este link TicoBox não está disponível.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const settings = await models.Settings.findOne({ ownerId: user.idWhatsApp }).select('questionsEnabled').lean();
      if (settings?.questionsEnabled === false) return res.status(404).json({ error: 'Este link TicoBox não está recebendo perguntas no momento.' });
      return res.json({
        profile: {
          username: user.username,
          profileId: user.uid || null,
          name: profileName(user),
          avatarVersion: avatarVersion(user),
        },
        maxQuestionLength: MAX_QUESTION_LENGTH,
      });
    } catch (error) {
      console.error('[TicoBox] GET /public/:username:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível abrir este link TicoBox.' });
    }
  });

  router.post('/public/:username/questions', publicQuestionLimiter, async (req, res) => {
    try {
      // Campo invisível anti-robô: não armazena remetente, endereço IP ou dados do navegador.
      if (typeof req.body?.website === 'string' && req.body.website.trim()) {
        return res.status(202).json({ received: true });
      }
      const text = textoLimpo(req.body?.text, MAX_QUESTION_LENGTH);
      if (!text) return res.status(400).json({ error: 'Escreva uma pergunta antes de enviar.' });
      if (Array.from(text).length > MAX_QUESTION_LENGTH) return res.status(400).json({ error: 'A pergunta excede 500 caracteres.' });
      const user = await findPublicUser(req.params.username);
      if (!user?.idWhatsApp || !user.username) return res.status(404).json({ error: 'Este link TicoBox não está disponível.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const settings = await models.Settings.findOne({ ownerId: user.idWhatsApp }).select('questionsEnabled').lean();
      if (settings?.questionsEnabled === false) return res.status(404).json({ error: 'Este perfil não está recebendo perguntas.' });

      // Anonimato estrutural: não persistimos identidade, IP, user-agent ou referenciador.
      await models.Question.create({
        ownerId: user.idWhatsApp,
        text,
        status: 'new',
      });
      return res.status(201).json({ received: true });
    } catch (error) {
      console.error('[TicoBox] POST /public/:username/questions:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível enviar sua pergunta.' });
    }
  });

  return router;
}

module.exports = { createTicoBoxPublicRouter };
