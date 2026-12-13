'use strict';

const express = require('express');
const { createTicoBoxStoryInsightsRouter } = require('./api.ticobox-story-insights');
const { createTicoBoxStoryMusicRouter, readMusicSelection } = require('./api.ticobox-story-music');
const { createTicoBoxStoryCommentsRouter } = require('./api.ticobox-story-comments');
const { library: defaultMusicLibrary, STORY_MAX_SECONDS } = require('../services/ticobox-music-library');

function createTicoBoxStoriesRouter({
  auth, accountAuth, Usuario, Follow, UserBlock, store, modelsOrUnavailable,
  storyIsVisible, publicStory, publicQuestion, textoLimpo,
  OBJECT_ID, DEFAULT_STORY_HOURS, MAX_STORY_TEXT, MAX_CAPTION_LENGTH,
  profileName, avatarVersion, resolveIdentityAliases = async ids => ids,
  musicLibrary = defaultMusicLibrary,
}) {
  const router = express.Router();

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

  router.use(createTicoBoxStoryInsightsRouter({
    auth, accountAuth, modelsOrUnavailable, storyIsVisible, identityAliases,
    sameIdentity, Usuario, profileName, avatarVersion, OBJECT_ID,
  }));

  router.use(createTicoBoxStoryMusicRouter({ auth, accountAuth, musicLibrary }));
  router.use(createTicoBoxStoryCommentsRouter({
    auth, accountAuth, Usuario, modelsOrUnavailable, storyIsVisible,
    textoLimpo, OBJECT_ID, profileName, avatarVersion, resolveIdentityAliases, sameIdentity,
  }));

  router.post('/stories/text', auth, accountAuth, async (req, res) => {
    try {
      const music = readMusicSelection(musicLibrary, req.body?.musicTrackId, req.body?.musicStartSeconds);
      const text = textoLimpo(req.body?.text, MAX_STORY_TEXT);
      if (!text) return res.status(400).json({ error: 'Escreva algo para publicar.' });
      if (Array.from(text).length > MAX_STORY_TEXT) return res.status(400).json({ error: 'O Story deve ter no máximo 500 caracteres.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      await store.cleanupExpiredStories?.(models.Story).catch(() => undefined);
      const story = await models.Story.create({
        ownerId: req.user.idWhatsApp,
        type: 'text',
        text,
        ...music,
        durationSeconds: STORY_MAX_SECONDS,
        expiresAt: new Date(Date.now() + DEFAULT_STORY_HOURS * 60 * 60 * 1000),
      });
      return res.status(201).json({ story: publicStory(story) });
    } catch (error) {
      if ([400, 404, 503].includes(error?.status)) return res.status(error.status).json({ error: error.message, code: error.code });
      console.error('[TicoBox] POST /stories/text:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível publicar seu Story.' });
    }
  });

  router.post('/stories/photo', auth, accountAuth,
    express.raw({ type: 'image/*', limit: '5mb' }),
    async (req, res) => {
      let story = null;
      try {
        const music = readMusicSelection(
          musicLibrary,
          req.headers['x-ticobox-music-track-id'],
          req.headers['x-ticobox-music-start-seconds'],
        );
        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const optimized = await store.optimizeImage(req.body, contentType);
        const models = await modelsOrUnavailable(res);
        if (!models) return;
        const caption = textoLimpo(req.headers['x-ticobox-caption'], MAX_CAPTION_LENGTH);
        if (Array.from(caption).length > MAX_CAPTION_LENGTH) return res.status(400).json({ error: 'A legenda deve ter no máximo 220 caracteres.' });
        await store.cleanupExpiredStories?.(models.Story).catch(() => undefined);
        story = await models.Story.create({
          ownerId: req.user.idWhatsApp,
          type: 'photo',
          caption,
          ...music,
          durationSeconds: STORY_MAX_SECONDS,
          mediaType: optimized.contentType,
          expiresAt: new Date(Date.now() + DEFAULT_STORY_HOURS * 60 * 60 * 1000),
        });
        await store.saveImage(story._id, req.user.idWhatsApp, optimized.buffer);
        return res.status(201).json({ story: publicStory(story) });
      } catch (error) {
        if (story?._id) {
          await store.removeImage(story._id).catch(() => undefined);
          try {
            const models = await store.getModels();
            await models.Story.deleteOne({ _id: story._id, ownerId: req.user.idWhatsApp });
          } catch {}
        }
        if (error?.status === 413) return res.status(413).json({ error: error.message });
        if ([400, 404, 503].includes(error?.status)) return res.status(error.status).json({ error: error.message, code: error.code });
        if (['TICOBOX_STORAGE_UNAVAILABLE', 'PROFILE_AVATAR_STORE_UNAVAILABLE'].includes(error?.code)) {
          return res.status(503).json({ error: 'O armazenamento Social-Tico está temporariamente indisponível.' });
        }
        const status = error?.message?.includes('imagem') || error?.message?.includes('Formato')
          || error?.message?.includes('JPG') ? 400 : 500;
        if (status === 500) console.error('[TicoBox] POST /stories/photo:', error?.message || error);
        return res.status(status).json({ error: status === 400 ? error.message : 'Não foi possível publicar a imagem.' });
      }
    });

  router.post('/stories/question/:id', auth, accountAuth, async (req, res) => {
    try {
      const music = readMusicSelection(musicLibrary, req.body?.musicTrackId, req.body?.musicStartSeconds);
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Pergunta inválida.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      await store.cleanupExpiredStories?.(models.Story).catch(() => undefined);
      const question = await models.Question.findOne({
        _id: req.params.id,
        ownerId: req.user.idWhatsApp,
        status: 'answered',
      });
      if (!question) return res.status(404).json({ error: 'Salve uma resposta antes de publicar o cartão.' });
      if (question.storyId) return res.status(409).json({ error: 'Esta resposta já foi publicada em um Story.' });
      const story = await models.Story.create({
        ownerId: req.user.idWhatsApp,
        type: 'question',
        question: question.text,
        answer: question.answer,
        ...music,
        durationSeconds: STORY_MAX_SECONDS,
        expiresAt: new Date(Date.now() + DEFAULT_STORY_HOURS * 60 * 60 * 1000),
      });
      question.storyId = story._id;
      await question.save();
      return res.status(201).json({ story: publicStory(story), question: publicQuestion(question) });
    } catch (error) {
      if ([400, 404, 503].includes(error?.status)) return res.status(error.status).json({ error: error.message, code: error.code });
      console.error('[TicoBox] POST /stories/question/:id:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível publicar o cartão da pergunta.' });
    }
  });

  router.get('/stories/feed', auth, accountAuth, async (req, res) => {
    try {
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      await store.cleanupExpiredStories?.(models.Story).catch(() => undefined);
      const viewerId = req.user.idWhatsApp;
      const viewerAliases = await identityAliases(viewerId);
      const viewerAliasSet = new Set(viewerAliases);
      const following = await Follow.find({
        followerId: { $in: viewerAliases },
        status: 'accepted',
      }).select('followingId').limit(150).lean();
      const rawFollowingIds = [...new Set(following.map(item => item.followingId).filter(Boolean))];
      const followingAliasLists = await Promise.all(rawFollowingIds.map(identityAliases));
      const followingIds = [...new Set(followingAliasLists.flat())];
      const followingAliasSet = new Set(followingIds);
      const candidateIds = [...new Set([...viewerAliases, ...followingIds])];
      const blocked = await UserBlock.find({
        $or: [
          { blockerId: { $in: viewerAliases }, blockedId: { $in: followingIds } },
          { blockerId: { $in: followingIds }, blockedId: { $in: viewerAliases } },
        ],
      }).select('blockerId blockedId').lean();
      const blockedIds = new Set();
      for (const item of blocked) {
        const targetId = viewerAliasSet.has(item.blockerId)
          ? item.blockedId
          : viewerAliasSet.has(item.blockedId) ? item.blockerId : null;
        if (!targetId) continue;
        (await identityAliases(targetId)).forEach(alias => blockedIds.add(alias));
      }
      const allowedIds = candidateIds.filter(ownerId => (
        viewerAliasSet.has(ownerId) || !blockedIds.has(ownerId)
      ));
      const rows = await models.Story.find({
        ownerId: { $in: allowedIds },
        expiresAt: { $gt: new Date() },
      }).sort({ createdAt: 1 }).limit(150).lean();

      const aliasesByOwner = new Map();
      const allOwnerAliases = new Set(allowedIds);
      await Promise.all(allowedIds.map(async ownerId => {
        const expanded = await identityAliases(ownerId);
        aliasesByOwner.set(ownerId, expanded);
        expanded.forEach(alias => allOwnerAliases.add(alias));
      }));
      const people = await Usuario.find({ idWhatsApp: { $in: [...allOwnerAliases] } })
        .select('idWhatsApp uid username displayName nome avatarUpdatedAt updatedAt')
        .lean();
      const peopleById = new Map(people.map(person => [person.idWhatsApp, person]));
      const authorScore = person => (
        (person?.uid ? 64 : 0)
        + (person?.username ? 16 : 0)
        + (person?.displayName ? 8 : 0)
        + (person?.nome ? 4 : 0)
        + (person?.avatarUpdatedAt ? 2 : 0)
      );
      const authorByIdentity = new Map();
      const identityKey = ownerId => (aliasesByOwner.get(ownerId) || [ownerId]).slice().sort().join('|');
      const mergeAuthorProfiles = candidates => {
        if (!candidates.length) return null;
        const best = field => candidates.find(person => (
          typeof person?.[field] === 'string' && person[field].trim()
        ))?.[field] || null;
        const bestDate = field => candidates.find(person => person?.[field])?.[field] || null;
        return {
          ...candidates[0],
          uid: best('uid'),
          username: best('username'),
          displayName: best('displayName'),
          nome: best('nome'),
          avatarUpdatedAt: bestDate('avatarUpdatedAt'),
          updatedAt: bestDate('updatedAt'),
        };
      };
      for (const ownerId of allowedIds) {
        const candidates = (aliasesByOwner.get(ownerId) || [ownerId])
          .map(alias => peopleById.get(alias))
          .filter(Boolean)
          .sort((a, b) => authorScore(b) - authorScore(a));
        const key = identityKey(ownerId);
        const selected = mergeAuthorProfiles(candidates);
        const current = authorByIdentity.get(key);
        if (selected && (!current || authorScore(selected) > authorScore(current))) {
          authorByIdentity.set(key, selected);
        }
      }

      const grouped = new Map();
      for (const row of rows) {
        const ownerAliases = aliasesByOwner.get(row.ownerId) || [row.ownerId];
        const isMine = ownerAliases.some(alias => viewerAliasSet.has(alias));
        const isFollowed = ownerAliases.some(alias => followingAliasSet.has(alias));
        if (!isMine && !isFollowed) continue;
        const key = identityKey(row.ownerId);
        const author = authorByIdentity.get(key);
        if (!author) continue;
        if (!grouped.has(key)) {
          grouped.set(key, {
            owner: {
              username: author.username || null,
              profileId: author.uid || null,
              name: profileName(author),
              avatarVersion: avatarVersion(author),
              isMine,
            },
            stories: [],
          });
        }
        const item = publicStory(row);
        item.likedByMe = Array.isArray(row.likes)
          && row.likes.some(userId => viewerAliasSet.has(userId));
        if (isMine) item.viewsCount = Array.isArray(row.views) ? row.views.length : 0;
        grouped.get(key).stories.push(item);
      }
      const feed = [...grouped.values()].sort((a, b) => Number(b.owner.isMine) - Number(a.owner.isMine));
      return res.json({ feed });
    } catch (error) {
      console.error('[TicoBox] GET /stories/feed:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível carregar os Stories.' });
    }
  });

  router.post('/stories/:id/like', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Story inválido.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const story = await models.Story.findOne({ _id: req.params.id }).lean();
      if (!await storyIsVisible(story, req.user.idWhatsApp)) {
        return res.status(404).json({ error: 'Story não encontrado.' });
      }
      if (await sameIdentity(story.ownerId, req.user.idWhatsApp)) {
        return res.status(403).json({ error: 'Você não pode curtir seu próprio Story.' });
      }
      const viewerAliases = await identityAliases(req.user.idWhatsApp);
      const alreadyLiked = Array.isArray(story.likes)
        && story.likes.some(userId => viewerAliases.includes(userId));
      const likeId = viewerAliases.slice().sort()[0] || req.user.idWhatsApp;
      const updated = await models.Story.findOneAndUpdate(
        { _id: req.params.id, expiresAt: { $gt: new Date() } },
        alreadyLiked
          ? { $pull: { likes: { $in: viewerAliases } } }
          : { $addToSet: { likes: likeId } },
        { new: true },
      ).lean();
      if (!updated) return res.status(404).json({ error: 'Story não encontrado.' });
      const likes = Array.isArray(updated.likes) ? updated.likes : [];
      return res.json({
        liked: likes.some(userId => viewerAliases.includes(userId)),
        likesCount: likes.length,
      });
    } catch (error) {
      console.error('[TicoBox] POST /stories/:id/like:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível atualizar a curtida deste Story.' });
    }
  });

  router.get('/stories/:id/image', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Story inválido.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const story = await models.Story.findOne({ _id: req.params.id, type: 'photo' }).lean();
      if (!await storyIsVisible(story, req.user.idWhatsApp)) {
        return res.status(404).json({ error: 'Imagem não encontrada.' });
      }
      const image = await store.getImage(story._id);
      if (!image) return res.status(404).json({ error: 'Imagem não encontrada.' });
      res.set({
        'Content-Type': image.contentType,
        'Content-Length': String(image.data.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.status(200).send(image.data);
    } catch (error) {
      console.error('[TicoBox] GET /stories/:id/image:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível carregar esta imagem.' });
    }
  });

  router.post('/stories/:id/report', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) {
        return res.status(400).json({ error: 'Story inválido.' });
      }
      const reason = String(req.body?.reason || '').trim().toLowerCase();
      const allowed = ['harassment', 'hate', 'sexual', 'threat', 'spam', 'other'];
      if (!allowed.includes(reason)) {
        return res.status(400).json({ error: 'Selecione um motivo válido.' });
      }
      const details = textoLimpo(req.body?.details, 500);
      if (Array.from(details).length > 500) {
        return res.status(400).json({ error: 'Os detalhes devem ter no máximo 500 caracteres.' });
      }
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const story = await models.Story.findOne({ _id: req.params.id }).lean();
      if (!await storyIsVisible(story, req.user.idWhatsApp)) {
        return res.status(404).json({ error: 'Story não encontrado.' });
      }
      if (await sameIdentity(story.ownerId, req.user.idWhatsApp)) {
        return res.status(403).json({ error: 'Você não pode denunciar seu próprio Story.' });
      }
      await models.Report.create({
        ownerId: story.ownerId,
        reporterId: req.user.idWhatsApp,
        targetType: 'story',
        storyId: story._id,
        reason,
        details,
        status: 'pending',
      });
      return res.status(201).json({ reported: true });
    } catch (error) {
      console.error('[TicoBox] POST /stories/:id/report:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível registrar a denúncia.' });
    }
  });

  router.delete('/stories/:id', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Story inválido.' });
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const ownerAliases = await identityAliases(req.user.idWhatsApp);
      const story = await models.Story.findOneAndDelete({
        _id: req.params.id,
        ownerId: { $in: ownerAliases },
      });
      if (!story) return res.status(404).json({ error: 'Story não encontrado.' });
      if (story.type === 'photo') await store.removeImage(story._id);
      return res.json({ deleted: true });
    } catch (error) {
      console.error('[TicoBox] DELETE /stories/:id:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível excluir o Story.' });
    }
  });

  return router;
}

module.exports = { createTicoBoxStoriesRouter };
