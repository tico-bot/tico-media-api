'use strict';

const express = require('express');
const { createTicoBoxStoriesRouter } = require('./api.ticobox-stories');
const { createTicoBoxPublicRouter } = require('./api.ticobox-public');
const DEFAULT_STORY_HOURS = 24;
const MAX_QUESTION_LENGTH = 500;
const MAX_ANSWER_LENGTH = 700;
const MAX_STORY_TEXT = 500;
const MAX_CAPTION_LENGTH = 220;
const OBJECT_ID = /^[a-f0-9]{24}$/i;

function textoLimpo(value, maximum, allowLines = true) {
  if (typeof value !== 'string') return '';
  const normalized = value.normalize('NFC').replace(/\r\n?/g, '\n');
  const withoutControls = normalized.replace(allowLines
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
    : /[\u0000-\u001f\u007f]/g, '');
  return withoutControls.trim();
}

function profileName(user) {
  const name = [user?.displayName, user?.nome, user?.username].find(value => (
    typeof value === 'string' && value.trim()
  ));
  return name ? name.trim() : 'Participante';
}

function avatarVersion(user) {
  const value = user?.avatarUpdatedAt || user?.updatedAt;
  return value ? new Date(value).getTime() : null;
}

function publicQuestion(question) {
  return {
    id: String(question._id),
    text: question.text,
    answer: question.answer || '',
    status: question.status,
    answeredAt: question.answeredAt || null,
    storyPublished: Boolean(question.storyId),
    createdAt: question.createdAt || null,
    updatedAt: question.updatedAt || null,
  };
}

function publicStory(story) {
  return {
    id: String(story._id),
    type: story.type,
    text: story.text || '',
    caption: story.caption || '',
    question: story.question || '',
    answer: story.answer || '',
    musicTrackId: story.musicTrackId || null,
    musicStartSeconds: Number(story.musicStartSeconds) || 0,
    durationSeconds: Math.min(10, Math.max(1, Number(story.durationSeconds) || 10)),
    createdAt: story.createdAt || null,
    expiresAt: story.expiresAt,
    likesCount: Array.isArray(story.likes) ? story.likes.length : 0,
    commentsCount: Array.isArray(story.comments) ? story.comments.length : 0,
    imagePath: story.type === 'photo' ? '/ticobox/stories/' + String(story._id) + '/image' : null,
  };
}

function createTicoBoxRouter({
  auth,
  accountAuth,
  Usuario,
  Follow,
  UserBlock,
  resolveIdentityAliases = async ids => ids,
  store = require('../services/ticobox-store'),
  musicLibrary = require('../services/ticobox-music-library').library,
  env = process.env,
} = {}) {
  if (typeof auth !== 'function' || typeof accountAuth !== 'function'
      || !Usuario || !Follow || !UserBlock || !store?.getModels) {
    throw new TypeError('Dependências obrigatórias do TicoBox não foram fornecidas.');
  }

  const router = express.Router();
  async function modelsOrUnavailable(res) {
    try {
      return await store.getModels();
    } catch (error) {
      if (error?.code === 'TICOBOX_STORAGE_UNAVAILABLE' || error?.code === 'PROFILE_AVATAR_STORE_UNAVAILABLE') {
        res.status(503).json({ error: 'O TicoBox está temporariamente indisponível. Verifique a conexão Social-Tico.' });
        return null;
      }
      throw error;
    }
  }

  async function findPublicUser(username) {
    const handle = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(handle)) return null;
    return Usuario.findOne({ username: handle })
      .select('idWhatsApp uid username displayName nome avatarUpdatedAt updatedAt profilePrivate')
      .lean();
  }

  async function identityAliases(rawId) {
    const original = typeof rawId === 'string' ? rawId.trim() : '';
    if (!original) return [];
    try {
      const aliases = await resolveIdentityAliases([original]);
      return [...new Set([original, ...(Array.isArray(aliases) ? aliases : [])].filter(Boolean))];
    } catch (error) {
      console.warn('[TicoBox] Falha ao resolver identidade PN/LID:', error?.message || error);
      return [original];
    }
  }

  async function sameIdentity(firstId, secondId) {
    const [firstAliases, secondAliases] = await Promise.all([
      identityAliases(firstId),
      identityAliases(secondId),
    ]);
    const known = new Set(firstAliases);
    return secondAliases.some(id => known.has(id));
  }

  async function storyIsVisible(story, viewerId) {
    if (!story || story.expiresAt <= new Date()) return false;
    const [viewerAliases, ownerAliases] = await Promise.all([
      identityAliases(viewerId),
      identityAliases(story.ownerId),
    ]);
    if (ownerAliases.some(id => viewerAliases.includes(id))) return true;
    const [follow, blockedByViewer, blockedByOwner] = await Promise.all([
      Follow.findOne({
        followerId: { $in: viewerAliases },
        followingId: { $in: ownerAliases },
        status: 'accepted',
      }).select('_id').lean(),
      UserBlock.findOne({
        blockerId: { $in: viewerAliases },
        blockedId: { $in: ownerAliases },
      }).select('_id').lean(),
      UserBlock.findOne({
        blockerId: { $in: ownerAliases },
        blockedId: { $in: viewerAliases },
      }).select('_id').lean(),
    ]);
    return Boolean(follow && !blockedByViewer && !blockedByOwner);
  }

  router.get('/me', auth, accountAuth, async (req, res) => {
    try {
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const user = await Usuario.findOne({ idWhatsApp: req.user.idWhatsApp })
        .select('uid username displayName nome avatarUpdatedAt updatedAt')
        .lean();
      if (!user?.username) return res.status(404).json({ error: 'Seu perfil ainda não possui um nome de usuário público.' });

      const settings = await models.Settings.findOneAndUpdate(
        { ownerId: req.user.idWhatsApp },
        { $setOnInsert: { ownerId: req.user.idWhatsApp, questionsEnabled: true } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean();
      const origin = env.TICO_PUBLIC_SITE_ORIGIN || '';
      return res.json({
        profile: {
          username: user.username,
          profileId: user.uid || null,
          name: profileName(user),
          avatarVersion: avatarVersion(user),
        },
        questionsEnabled: settings?.questionsEnabled !== false,
        maxImageBytes: store.MAX_IMAGE_BYTES || 5 * 1024 * 1024,
        storyDurationHours: DEFAULT_STORY_HOURS,
        publicPath: 'perguntas.html?u=' + encodeURIComponent(user.username),
        publicOriginConfigured: Boolean(origin),
      });
    } catch (error) {
      console.error('[TicoBox] GET /me:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível carregar suas configurações do TicoBox.' });
    }
  });

  router.patch('/settings', auth, accountAuth, async (req, res) => {
    try {
      if (typeof req.body?.questionsEnabled !== 'boolean') {
        return res.status(400).json({ error: 'Informe se o recebimento de perguntas ficará ativo.' });
      }
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const settings = await models.Settings.findOneAndUpdate(
        { ownerId: req.user.idWhatsApp },
        { $set: { questionsEnabled: req.body.questionsEnabled }, $setOnInsert: { ownerId: req.user.idWhatsApp } },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
      ).lean();
      return res.json({ questionsEnabled: settings.questionsEnabled });
    } catch (error) {
      console.error('[TicoBox] PATCH /settings:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível atualizar a privacidade do TicoBox.' });
    }
  });

  router.get('/inbox', auth, accountAuth, async (req, res) => {
    try {
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const view = String(req.query.view || 'active');
      if (!['active', 'archived', 'all'].includes(view)) {
        return res.status(400).json({ error: 'Filtro da caixa de entrada inválido.' });
      }
      const filter = { ownerId: req.user.idWhatsApp };
      if (view === 'active') filter.status = { $in: ['new', 'answered'] };
      if (view === 'archived') filter.status = 'archived';
      const rows = await models.Question.find(filter).sort({ createdAt: -1 }).limit(100).lean();
      return res.json({ questions: rows.map(publicQuestion), total: rows.length });
    } catch (error) {
      console.error('[TicoBox] GET /inbox:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível carregar sua caixa de perguntas.' });
    }
  });

  router.post('/questions/:id/answer', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Pergunta inválida.' });
      const answer = textoLimpo(req.body?.answer, MAX_ANSWER_LENGTH);
      if (!answer) return res.status(400).json({ error: 'Escreva uma resposta antes de salvar.' });
      if (Array.from(answer).length > MAX_ANSWER_LENGTH) return res.status(400).json({ error: 'A resposta deve ter no máximo 700 caracteres.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const updated = await models.Question.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.user.idWhatsApp, status: { $ne: 'archived' } },
        { $set: { answer, status: 'answered', answeredAt: new Date() } },
        { new: true, runValidators: true },
      );
      if (!updated) return res.status(404).json({ error: 'Pergunta não encontrada ou arquivada.' });
      return res.json({ question: publicQuestion(updated) });
    } catch (error) {
      console.error('[TicoBox] POST /questions/:id/answer:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível salvar sua resposta.' });
    }
  });

  router.patch('/questions/:id/archive', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Pergunta inválida.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const question = await models.Question.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.user.idWhatsApp },
        { $set: { status: 'archived' } },
        { new: true },
      );
      if (!question) return res.status(404).json({ error: 'Pergunta não encontrada.' });
      return res.json({ question: publicQuestion(question) });
    } catch (error) {
      console.error('[TicoBox] PATCH /questions/:id/archive:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível arquivar a pergunta.' });
    }
  });

  router.patch('/questions/:id/restore', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Pergunta inválida.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const question = await models.Question.findOneAndUpdate(
        { _id: req.params.id, ownerId: req.user.idWhatsApp, status: 'archived' },
        { $set: { status: 'new' } },
        { new: true },
      );
      if (!question) return res.status(404).json({ error: 'Pergunta arquivada não encontrada.' });
      return res.json({ question: publicQuestion(question) });
    } catch (error) {
      console.error('[TicoBox] PATCH /questions/:id/restore:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível restaurar a pergunta.' });
    }
  });

  router.delete('/questions/:id', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Pergunta inválida.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const result = await models.Question.deleteOne({ _id: req.params.id, ownerId: req.user.idWhatsApp });
      if (!result.deletedCount) return res.status(404).json({ error: 'Pergunta não encontrada.' });
      return res.json({ deleted: true });
    } catch (error) {
      console.error('[TicoBox] DELETE /questions/:id:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível excluir a pergunta.' });
    }
  });

  router.post('/questions/:id/report', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Pergunta inválida.' });
      const reason = String(req.body?.reason || '').trim().toLowerCase();
      const allowed = ['harassment', 'hate', 'sexual', 'threat', 'spam', 'other'];
      if (!allowed.includes(reason)) return res.status(400).json({ error: 'Selecione um motivo válido.' });
      const details = textoLimpo(req.body?.details, 500);
      if (Array.from(details).length > 500) return res.status(400).json({ error: 'Os detalhes devem ter no máximo 500 caracteres.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const question = await models.Question.findOne({ _id: req.params.id, ownerId: req.user.idWhatsApp }).lean();
      if (!question) return res.status(404).json({ error: 'Pergunta não encontrada.' });
      await models.Report.create({
        ownerId: req.user.idWhatsApp,
        reporterId: req.user.idWhatsApp,
        targetType: 'question',
        questionId: question._id,
        reason,
        details,
        status: 'pending',
      });
      await models.Question.updateOne(
        { _id: question._id, ownerId: req.user.idWhatsApp },
        { $set: { status: 'archived' } },
      );
      return res.status(201).json({ reported: true });
    } catch (error) {
      console.error('[TicoBox] POST /questions/:id/report:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível registrar a denúncia.' });
    }
  });

  router.use(createTicoBoxStoriesRouter({
    auth, accountAuth, Usuario, Follow, UserBlock, store, modelsOrUnavailable,
    storyIsVisible, publicStory, publicQuestion, textoLimpo,
    OBJECT_ID, DEFAULT_STORY_HOURS, MAX_STORY_TEXT, MAX_CAPTION_LENGTH,
    profileName, avatarVersion, resolveIdentityAliases, musicLibrary,
  }));

  router.use(createTicoBoxPublicRouter({
    modelsOrUnavailable, findPublicUser,
    textoLimpo, profileName, avatarVersion, MAX_QUESTION_LENGTH, env,
  }));
  return router;
}

module.exports = {
  createTicoBoxRouter,
  textoLimpo,
  publicQuestion,
  publicStory,
  MAX_QUESTION_LENGTH,
  MAX_ANSWER_LENGTH,
  MAX_STORY_TEXT,
  MAX_CAPTION_LENGTH,
};
