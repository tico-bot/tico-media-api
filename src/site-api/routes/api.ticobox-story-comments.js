'use strict';
const express = require('express');
const mongoose = require('mongoose');

function createTicoBoxStoryCommentsRouter({
  auth, accountAuth, Usuario, modelsOrUnavailable, storyIsVisible,
  textoLimpo, OBJECT_ID, profileName, avatarVersion, resolveIdentityAliases, sameIdentity,
}) {
  const router = express.Router();
  const MAX_COMMENT_LENGTH = 60;
  const MAX_STORY_COMMENTS = 500;
  const MAX_REPLIES_PER_COMMENT = 30;

  async function aliasesFor(rawId) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id) return [];
    try {
      const result = await resolveIdentityAliases([id]);
      return [...new Set([id, ...(Array.isArray(result) ? result : [])].filter(Boolean))];
    } catch { return [id]; }
  }

  async function publicComments(rows, viewerId, ownerId) {
    const viewerAliases = await aliasesFor(viewerId);
    const ownerAliases = await aliasesFor(ownerId);
    const authorIds = [...new Set(rows.map(row => String(row.authorId || '')).filter(Boolean))];
    const aliasesByAuthor = new Map();
    const allAliases = new Set();
    await Promise.all(authorIds.map(async id => {
      const aliases = await aliasesFor(id);
      aliasesByAuthor.set(id, aliases);
      aliases.forEach(alias => allAliases.add(alias));
    }));
    const people = allAliases.size
      ? await Usuario.find({ idWhatsApp: { $in: [...allAliases] } })
        .select('idWhatsApp uid username displayName nome avatarUpdatedAt updatedAt').lean()
      : [];
    const peopleById = new Map((people || []).map(person => [person.idWhatsApp, person]));

    return rows.map(row => {
      const authorAliases = aliasesByAuthor.get(String(row.authorId || '')) || [];
      const authorCandidates = authorAliases
        .map(id => peopleById.get(id))
        .filter(Boolean);
      const hasPublicProfile = person => /^[a-f0-9]{24}$/i.test(String(person?.uid || ''));
      const author = authorCandidates.find(person => hasPublicProfile(person)
          && typeof person.username === 'string' && person.username.trim())
        || authorCandidates.find(hasPublicProfile)
        || authorCandidates.find(person => typeof person.username === 'string' && person.username.trim())
        || authorCandidates[0]
        || null;
      return {
        id: String(row._id),
        parentId: row.parentId ? String(row.parentId) : null,
        text: String(row.text || ''),
        createdAt: row.createdAt || null,
        author: {
          username: author?.username || null,
          profileId: author?.uid || null,
          name: profileName(author),
          avatarVersion: avatarVersion(author),
        },
        canDelete: authorAliases.some(id => viewerAliases.includes(id))
          || ownerAliases.some(id => viewerAliases.includes(id)),
      };
    });
  }

  async function visibleStory(storyId, viewerId, res) {
    const models = await modelsOrUnavailable(res);
    if (!models) return null;
    const story = await models.Story.findOne({ _id: storyId }).lean();
    if (!await storyIsVisible(story, viewerId)) return null;
    return { models, story };
  }

  router.get('/stories/:id/comments', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Story inválido.' });
      const found = await visibleStory(req.params.id, req.user.idWhatsApp, res);
      if (!found) return res.status(404).json({ error: 'Story não encontrado.' });
      const rows = Array.isArray(found.story.comments) ? found.story.comments : [];
      const comments = await publicComments(rows, req.user.idWhatsApp, found.story.ownerId);
      return res.json({ comments, commentsCount: comments.length });
    } catch (error) {
      console.error('[TicoBox] GET story comments:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível carregar os comentários.' });
    }
  });

  router.post('/stories/:id/comments', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) return res.status(400).json({ error: 'Story inválido.' });
      const text = textoLimpo(req.body?.text, MAX_COMMENT_LENGTH, false);
      if (!text) return res.status(400).json({ error: 'Escreva um comentário.' });
      if (Array.from(text).length > MAX_COMMENT_LENGTH) {
        return res.status(400).json({ error: 'O comentário deve ter no máximo 60 caracteres.' });
      }
      const found = await visibleStory(req.params.id, req.user.idWhatsApp, res);
      if (!found) return res.status(404).json({ error: 'Story não encontrado.' });
      const rows = Array.isArray(found.story.comments) ? found.story.comments : [];
      if (rows.length >= MAX_STORY_COMMENTS) return res.status(429).json({ error: 'Este Story atingiu o limite de comentários.' });

      let parentId = null;
      const requestedParentId = String(req.body?.parentId || '').trim();
      if (requestedParentId) {
        if (!OBJECT_ID.test(requestedParentId)) return res.status(400).json({ error: 'Comentário de resposta inválido.' });
        const parent = rows.find(row => String(row._id) === requestedParentId);
        if (!parent) return res.status(404).json({ error: 'O comentário que você deseja responder não existe mais.' });
        parentId = String(parent.parentId || parent._id);
        const replyCount = rows.filter(row => String(row.parentId || '') === parentId).length;
        if (replyCount >= MAX_REPLIES_PER_COMMENT) return res.status(429).json({ error: 'Esta conversa atingiu o limite de respostas.' });
      }

      const authorAliases = await aliasesFor(req.user.idWhatsApp);
      const authorId = authorAliases.slice().sort()[0] || req.user.idWhatsApp;
      const comment = {
        _id: new mongoose.Types.ObjectId(),
        parentId,
        authorId,
        text,
        mentions: [...new Set(Array.from(text.matchAll(/@([a-z0-9_]{3,30})/gi), match => match[1].toLowerCase()))],
        createdAt: new Date(),
      };
      const updated = await found.models.Story.findOneAndUpdate(
        { _id: req.params.id, expiresAt: { $gt: new Date() } },
        { $push: { comments: comment } },
        { new: true },
      ).lean();
      if (!updated) return res.status(404).json({ error: 'Story não encontrado.' });
      const [publicComment] = await publicComments([comment], req.user.idWhatsApp, found.story.ownerId);
      return res.status(201).json({
        comment: publicComment,
        commentsCount: Array.isArray(updated.comments) ? updated.comments.length : rows.length + 1,
      });
    } catch (error) {
      console.error('[TicoBox] POST story comment:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível publicar o comentário.' });
    }
  });

  router.delete('/stories/:id/comments/:commentId', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || '')) || !OBJECT_ID.test(String(req.params.commentId || ''))) {
        return res.status(400).json({ error: 'Comentário inválido.' });
      }
      const found = await visibleStory(req.params.id, req.user.idWhatsApp, res);
      if (!found) return res.status(404).json({ error: 'Story não encontrado.' });
      const rows = Array.isArray(found.story.comments) ? found.story.comments : [];
      const comment = rows.find(row => String(row._id) === String(req.params.commentId));
      if (!comment) return res.status(404).json({ error: 'Comentário não encontrado.' });
      const isOwner = await sameIdentity(found.story.ownerId, req.user.idWhatsApp);
      const isAuthor = await sameIdentity(String(comment.authorId || ''), req.user.idWhatsApp);
      if (!isOwner && !isAuthor) return res.status(403).json({ error: 'Você não pode excluir este comentário.' });

      const ids = new Set([String(comment._id)]);
      if (!comment.parentId) rows.filter(row => String(row.parentId || '') === String(comment._id))
        .forEach(row => ids.add(String(row._id)));
      const updated = await found.models.Story.findOneAndUpdate(
        { _id: req.params.id, expiresAt: { $gt: new Date() } },
        { $pull: { comments: { _id: { $in: [...ids] } } } },
        { new: true },
      ).lean();
      if (!updated) return res.status(404).json({ error: 'Story não encontrado.' });
      return res.json({
        deleted: true,
        commentsCount: Array.isArray(updated.comments) ? updated.comments.length : Math.max(0, rows.length - ids.size),
      });
    } catch (error) {
      console.error('[TicoBox] DELETE story comment:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível excluir o comentário.' });
    }
  });

  return router;
}
module.exports = { createTicoBoxStoryCommentsRouter };