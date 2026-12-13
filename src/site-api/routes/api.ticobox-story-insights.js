'use strict';

const express = require('express');

function createTicoBoxStoryInsightsRouter({
  auth, accountAuth, modelsOrUnavailable, storyIsVisible, identityAliases,
  sameIdentity, Usuario, profileName, avatarVersion, OBJECT_ID,
}) {
  const router = express.Router();

  router.post('/stories/:id/view', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) {
        return res.status(400).json({ error: 'Story inválido.' });
      }
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const story = await models.Story.findOne({ _id: req.params.id }).lean();
      if (!await storyIsVisible(story, req.user.idWhatsApp)) {
        return res.status(404).json({ error: 'Story não encontrado.' });
      }
      if (await sameIdentity(story.ownerId, req.user.idWhatsApp)) {
        return res.json({
          recorded: false,
          viewsCount: Array.isArray(story.views) ? story.views.length : 0,
        });
      }

      const aliases = await identityAliases(req.user.idWhatsApp);
      const viewerId = aliases.slice().sort()[0] || req.user.idWhatsApp;
      const updated = await models.Story.findOneAndUpdate(
        {
          _id: req.params.id,
          expiresAt: { $gt: new Date() },
          views: { $ne: viewerId },
        },
        { $addToSet: { views: viewerId } },
        { new: true },
      ).lean();

      if (updated) {
        return res.json({
          recorded: true,
          viewsCount: Array.isArray(updated.views) ? updated.views.length : 0,
        });
      }

      const current = await models.Story.findOne({
        _id: req.params.id,
        expiresAt: { $gt: new Date() },
      }).lean();
      if (!current) return res.status(404).json({ error: 'Story não encontrado.' });
      return res.json({
        recorded: false,
        viewsCount: Array.isArray(current.views) ? current.views.length : 0,
      });
    } catch (error) {
      console.error('[TicoBox] POST /stories/:id/view:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível registrar a visualização deste Story.' });
    }
  });

  router.get('/stories/:id/insights', auth, accountAuth, async (req, res) => {
    try {
      if (!OBJECT_ID.test(String(req.params.id || ''))) {
        return res.status(400).json({ error: 'Story inválido.' });
      }
      const models = await modelsOrUnavailable(res);
      if (!models) return;
      const story = await models.Story.findOne({ _id: req.params.id }).lean();
      if (!story || story.expiresAt <= new Date()) {
        return res.status(404).json({ error: 'Story não encontrado ou expirado.' });
      }
      if (!await sameIdentity(story.ownerId, req.user.idWhatsApp)) {
        return res.status(403).json({ error: 'Somente o proprietário pode consultar a atividade deste Story.' });
      }

      const ownerAliases = new Set(await identityAliases(story.ownerId));
      const viewIds = [...new Set((Array.isArray(story.views) ? story.views : [])
        .filter(id => typeof id === 'string' && id.trim()))];
      const likeIds = [...new Set((Array.isArray(story.likes) ? story.likes : [])
        .filter(id => typeof id === 'string' && id.trim()))];
      const rawIds = [...new Set([...viewIds, ...likeIds])];
      const aliasLists = await Promise.all(rawIds.map(identityAliases));
      const identities = new Map();

      aliasLists.forEach((aliases, index) => {
        if (aliases.some(alias => ownerAliases.has(alias))) return;
        const key = aliases.slice().sort().join('|');
        if (!key) return;
        if (!identities.has(key)) identities.set(key, { aliases: new Set(aliases) });
      });

      const allAliases = [...new Set([...identities.values()].flatMap(item => [...item.aliases]))];
      const people = allAliases.length
        ? await Usuario.find({ idWhatsApp: { $in: allAliases } })
          .select('idWhatsApp uid username displayName nome avatarUpdatedAt updatedAt')
          .lean()
        : [];
      const peopleById = new Map(people.map(person => [person.idWhatsApp, person]));
      const score = person => (
        (person?.uid ? 64 : 0)
        + (person?.username ? 16 : 0)
        + (person?.displayName ? 8 : 0)
        + (person?.nome ? 4 : 0)
        + (person?.avatarUpdatedAt ? 2 : 0)
      );

      const viewers = [...identities.values()].map(identity => {
        const aliases = [...identity.aliases];
        const candidates = aliases.map(alias => peopleById.get(alias))
          .filter(Boolean)
          .sort((a, b) => score(b) - score(a));
        const best = field => candidates.find(person => (
          typeof person?.[field] === 'string' && person[field].trim()
        ))?.[field] || null;
        const bestDate = field => candidates.find(person => person?.[field])?.[field] || null;
        const person = candidates.length ? {
          ...candidates[0],
          uid: best('uid'),
          username: best('username'),
          displayName: best('displayName'),
          nome: best('nome'),
          avatarUpdatedAt: bestDate('avatarUpdatedAt'),
          updatedAt: bestDate('updatedAt'),
        } : null;
        const aliasSet = new Set(aliases);
        return {
          name: profileName(person),
          username: person?.username || null,
          profileId: person?.uid || null,
          avatarVersion: avatarVersion(person),
          liked: likeIds.some(id => aliasSet.has(id)),
        };
      }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

      return res.json({
        viewsCount: viewers.length,
        likesCount: viewers.filter(viewer => viewer.liked).length,
        viewers,
      });
    } catch (error) {
      console.error('[TicoBox] GET /stories/:id/insights:', error?.message || error);
      return res.status(500).json({ error: 'Não foi possível carregar a atividade deste Story.' });
    }
  });

  return router;
}

module.exports = { createTicoBoxStoryInsightsRouter };
