'use strict';

const express = require('express');
const { createAuthMiddleware } = require('./avatar');

const PROFILE_ID = /^[a-f0-9]{24}$/i;
const PROFILE_VIEW_LIMIT = 50;
const PROFILE_VIEW_RETENTION_DAYS = 10;
const PROFILE_VIEW_RETENTION_SECONDS = PROFILE_VIEW_RETENTION_DAYS * 24 * 60 * 60;
const PROFILE_VIEW_WINDOW_MS = PROFILE_VIEW_RETENTION_SECONDS * 1000;

function validProfileId(value) {
  return typeof value === 'string' && PROFILE_ID.test(value);
}

function normalizeJid(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toLowerCase();
  const match = raw.match(/^([^@]+)@(s\.whatsapp\.net|lid)$/);
  if (!match) return null;
  return match[1].split(':')[0] + '@' + match[2];
}

function phoneVariants(jid) {
  const digits = String(jid || '').replace(/@s\.whatsapp\.net$/i, '').replace(/\D/g, '');
  if (!digits) return [];
  const variants = new Set([digits]);
  const hasCountryCode = digits.startsWith('55') && (digits.length === 12 || digits.length === 13);
  const national = hasCountryCode ? digits.slice(2) : digits;
  if (national.length !== 10 && national.length !== 11) return [...variants];

  const ddd = national.slice(0, 2);
  const subscriber = national.slice(2);
  const prefixes = hasCountryCode ? ['55', ''] : ['', '55'];
  for (const prefix of prefixes) {
    variants.add(prefix + national);
    if (subscriber.length === 8) variants.add(prefix + ddd + '9' + subscriber);
    else if (subscriber.length === 9 && subscriber.startsWith('9')) {
      variants.add(prefix + ddd + subscriber.slice(1));
    }
  }
  return [...variants].map(number => number + '@s.whatsapp.net');
}

async function resolveIdentityAliases(rawJid, identityMappingsCollection) {
  const initial = normalizeJid(rawJid);
  if (!initial) return [];
  const ids = new Set([initial]);
  const pns = new Set(initial.endsWith('@s.whatsapp.net') ? phoneVariants(initial) : []);
  const lids = new Set(initial.endsWith('@lid') ? [initial] : []);
  const conditions = [];
  if (pns.size) conditions.push({ pn: { $in: [...pns] } });
  if (lids.size) conditions.push({ lid: { $in: [...lids] } });
  if (!conditions.length) return [...ids];

  let rows = await identityMappingsCollection.find({ $or: conditions }, {
    projection: { lid: 1, pn: 1, _id: 0 },
  }).toArray();

  // A LID lookup alone cannot reveal conflicting LIDs attached to the same PN.
  if (lids.size && !pns.size && rows.length) {
    const relatedPns = [...new Set(rows.map(row => normalizeJid(row.pn)).filter(Boolean))];
    if (relatedPns.length) {
      const relatedRows = await identityMappingsCollection.find(
        { pn: { $in: relatedPns } },
        { projection: { lid: 1, pn: 1, _id: 0 } },
      ).toArray();
      rows = [...rows, ...relatedRows];
    }
  }

  const pairs = new Map();
  const lidsByPn = new Map();
  const pnsByLid = new Map();
  for (const row of rows) {
    const lid = normalizeJid(row.lid);
    const pn = normalizeJid(row.pn);
    if (!lid?.endsWith('@lid') || !pn?.endsWith('@s.whatsapp.net')) continue;
    pairs.set(lid + '|' + pn, { lid, pn });
    if (!lidsByPn.has(pn)) lidsByPn.set(pn, new Set());
    if (!pnsByLid.has(lid)) pnsByLid.set(lid, new Set());
    lidsByPn.get(pn).add(lid);
    pnsByLid.get(lid).add(pn);
  }

  for (const { lid, pn } of pairs.values()) {
    // Ambiguous PN/LID relations are deliberately not expanded.
    if (lidsByPn.get(pn)?.size !== 1 || pnsByLid.get(lid)?.size !== 1) continue;
    ids.add(lid);
    ids.add(pn);
    for (const variant of phoneVariants(pn)) ids.add(variant);
  }
  return [...ids];
}

function safeDisplayName(person = {}) {
  const ids = [person.idWhatsApp].filter(Boolean).map(value => String(value).toLowerCase());
  for (const candidate of [person.displayName, person.nome, person.username, person.name]) {
    if (typeof candidate !== 'string') continue;
    const value = candidate.trim().replace(/[\r\n]+/g, ' ');
    if (!value || value.length > 80) continue;
    if (ids.includes(value.toLowerCase())) continue;
    if (/^@?\+?[\d\s().-]+$/.test(value)) continue;
    if (/^\d+@(s\.whatsapp\.net|lid)$/i.test(value)) continue;
    return value;
  }
  return 'Participante';
}

function createProfileViewsRouter({
  usersCollection,
  profileViewsCollection,
  followsCollection,
  userBlocksCollection,
  identityMappingsCollection,
  jwtSecret,
}) {
  if (!usersCollection || !profileViewsCollection || !followsCollection
      || !userBlocksCollection || !identityMappingsCollection || !jwtSecret) {
    throw new TypeError('As coleções e JWT da API de visualizações são obrigatórios.');
  }

  const router = express.Router();
  const authenticate = createAuthMiddleware({ usersCollection, jwtSecret });
  function requireSocialAccount(req, res, next) {
    if (req.ticoAccount?.tokenType === 'profile') {
      return res.status(403).json({ error: 'Entre com sua conta para usar o histórico de visualizações.' });
    }
    return next();
  }

  router.post('/user/profile/:identifier/view', authenticate, requireSocialAccount, async (req, res) => {
    try {
      const identifier = String(req.params.identifier || '').trim();
      let target = null;
      if (/^[a-z0-9_]{3,30}$/i.test(identifier)) {
        target = await usersCollection.findOne(
          { username: identifier.toLowerCase() },
          { projection: { idWhatsApp: 1, uid: 1, profilePrivate: 1, profileViewHistoryEnabled: 1 } },
        );
      } else if (validProfileId(identifier)) {
        target = await usersCollection.findOne(
          { uid: identifier.toLowerCase() },
          { projection: { idWhatsApp: 1, uid: 1, profilePrivate: 1, profileViewHistoryEnabled: 1 } },
        );
      }
      if (!target?.uid || !validProfileId(String(target.uid))) {
        return res.status(404).json({ error: 'Perfil não encontrado.' });
      }

      const viewer = await usersCollection.findOne(
        { idWhatsApp: req.ticoAccount.idWhatsApp },
        { projection: { idWhatsApp: 1, uid: 1, profileViewHistoryEnabled: 1 } },
      );
      if (!viewer?.uid || !validProfileId(String(viewer.uid))) {
        return res.status(404).json({ error: 'Seu perfil não está disponível para registrar visitas.' });
      }
      const targetUid = String(target.uid).toLowerCase();
      const viewerUid = String(viewer.uid).toLowerCase();
      if (viewerUid === targetUid) return res.json({ recorded: false });
      if (viewer.profileViewHistoryEnabled === false || target.profileViewHistoryEnabled === false) {
        return res.json({ recorded: false });
      }

      const [blockByViewer, blockByTarget] = await Promise.all([
        userBlocksCollection.findOne({
          blockerId: viewer.idWhatsApp,
          blockedId: target.idWhatsApp,
        }, { projection: { _id: 1 } }),
        userBlocksCollection.findOne({
          blockerId: target.idWhatsApp,
          blockedId: viewer.idWhatsApp,
        }, { projection: { _id: 1 } }),
      ]);
      if (blockByViewer || blockByTarget) return res.json({ recorded: false });

      if (target.profilePrivate === true) {
        const accepted = await followsCollection.findOne({
          followerId: viewer.idWhatsApp,
          followingId: target.idWhatsApp,
          status: 'accepted',
        }, { projection: { _id: 1 } });
        if (!accepted) return res.json({ recorded: false });
      }

      await profileViewsCollection.updateOne(
        { profileId: targetUid, viewerProfileId: viewerUid },
        { $set: { viewedAt: new Date() } },
        { upsert: true },
      );
      return res.json({ recorded: true });
    } catch (error) {
      console.error('[Tico Media API] Falha ao registrar visualização:', error?.name || 'Erro');
      return res.status(500).json({ error: 'Não foi possível registrar esta visualização.' });
    }
  });

  router.get('/user/profile-views', authenticate, requireSocialAccount, async (req, res) => {
    try {
      const owner = await usersCollection.findOne(
        { idWhatsApp: req.ticoAccount.idWhatsApp },
        { projection: { idWhatsApp: 1, uid: 1, profileViewHistoryEnabled: 1 } },
      );
      if (!owner?.uid || !validProfileId(String(owner.uid))) {
        return res.status(404).json({ error: 'Perfil não encontrado.' });
      }
      if (owner.profileViewHistoryEnabled === false) {
        return res.json({
          enabled: false,
          visitors: [],
          total: 0,
          retentionDays: PROFILE_VIEW_RETENTION_DAYS,
        });
      }

      const requestedOffset = Number.parseInt(req.query.offset || '0', 10);
      const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0
        ? Math.min(100000, requestedOffset)
        : 0;
      const now = new Date();
      const cutoff = new Date(now.getTime() - PROFILE_VIEW_WINDOW_MS);
      const records = await profileViewsCollection.find({
        profileId: String(owner.uid).toLowerCase(),
        viewedAt: { $gte: cutoff, $lte: now },
      }).sort({ viewedAt: -1 }).skip(offset).limit(PROFILE_VIEW_LIMIT + 1).toArray();

      const hasMore = records.length > PROFILE_VIEW_LIMIT;
      const pageRecords = hasMore ? records.slice(0, PROFILE_VIEW_LIMIT) : records;
      const profileIds = [...new Set(
        pageRecords.map(record => String(record.viewerProfileId || '').toLowerCase()).filter(validProfileId),
      )];
      const people = profileIds.length
        ? await usersCollection.find({
          uid: { $in: profileIds },
          profileViewHistoryEnabled: { $ne: false },
        }, {
          projection: {
            uid: 1,
            idWhatsApp: 1,
            username: 1,
            displayName: 1,
            nome: 1,
            avatarUpdatedAt: 1,
          },
        }).toArray()
        : [];

      const peopleByUid = new Map(people.map(person => [String(person.uid).toLowerCase(), person]));
      const whatsappIds = people.map(person => person.idWhatsApp).filter(Boolean);
      const blocks = whatsappIds.length
        ? await userBlocksCollection.find({
          $or: [
            { blockerId: { $in: whatsappIds }, blockedId: owner.idWhatsApp },
            { blockerId: owner.idWhatsApp, blockedId: { $in: whatsappIds } },
          ],
        }, { projection: { blockerId: 1, blockedId: 1, _id: 0 } }).toArray()
        : [];
      const blockedIds = new Set();
      for (const block of blocks) {
        if (block.blockerId !== owner.idWhatsApp) blockedIds.add(block.blockerId);
        if (block.blockedId !== owner.idWhatsApp) blockedIds.add(block.blockedId);
      }

      const visitors = pageRecords.map(record => {
        const person = peopleByUid.get(String(record.viewerProfileId || '').toLowerCase());
        if (!person || blockedIds.has(person.idWhatsApp)) return null;
        return {
          profileId: String(person.uid),
          username: person.username || null,
          name: safeDisplayName(person),
          avatarVersion: person.avatarUpdatedAt ? new Date(person.avatarUpdatedAt).getTime() : null,
          viewedAt: record.viewedAt,
        };
      }).filter(Boolean);

      return res.json({
        enabled: true,
        visitors,
        total: visitors.length,
        retentionDays: PROFILE_VIEW_RETENTION_DAYS,
        hasMore,
        nextOffset: hasMore ? offset + PROFILE_VIEW_LIMIT : null,
      });
    } catch (error) {
      console.error('[Tico Media API] Falha ao consultar visualizações:', error?.name || 'Erro');
      return res.status(503).json({ error: 'Não foi possível carregar o histórico de visualizações.' });
    }
  });

  router.patch('/user/profile-views/privacy', authenticate, requireSocialAccount, async (req, res) => {
    const enabled = req.body?.profileViewHistoryEnabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'profileViewHistoryEnabled deve ser true ou false.' });
    }

    try {
      const idWhatsApp = req.ticoAccount.idWhatsApp;
      const aliases = await resolveIdentityAliases(idWhatsApp, identityMappingsCollection);
      const users = await usersCollection.find(
        { idWhatsApp: { $in: aliases } },
        { projection: { uid: 1, _id: 0 } },
      ).toArray();
      const profileIds = [...new Set(
        users.map(user => String(user.uid || '').toLowerCase()).filter(validProfileId),
      )];

      const result = await usersCollection.updateMany(
        { idWhatsApp: { $in: aliases } },
        { $set: { profileViewHistoryEnabled: enabled } },
      );
      if (!result.matchedCount) {
        return res.status(404).json({ error: 'Usuário não encontrado.' });
      }

      let deletedCount = 0;
      if (!enabled && profileIds.length) {
        const deleted = await profileViewsCollection.deleteMany({
          $or: [
            { profileId: { $in: profileIds } },
            { viewerProfileId: { $in: profileIds } },
          ],
        });
        deletedCount = Number(deleted.deletedCount || 0);
      }

      return res.json({
        profileViewHistoryEnabled: enabled,
        clearedHistory: !enabled,
        deletedCount,
      });
    } catch (error) {
      console.error('[Tico Media API] Falha ao atualizar privacidade:', error?.name || 'Erro');
      return res.status(503).json({ error: 'Não foi possível atualizar a privacidade do histórico.' });
    }
  });

  return router;
}

async function ensureProfileViewIndexes(collection) {
  let indexes = [];
  try {
    indexes = await collection.indexes();
  } catch (error) {
    if (error.code !== 26 && error.codeName !== 'NamespaceNotFound') throw error;
  }

  const ttlIndex = indexes.find(index => {
    const keys = Object.keys(index.key || {});
    return keys.length === 1 && index.key.viewedAt === 1;
  });
  if (ttlIndex && Number(ttlIndex.expireAfterSeconds) !== PROFILE_VIEW_RETENTION_SECONDS) {
    await collection.dropIndex(ttlIndex.name);
  }

  await collection.createIndex(
    { profileId: 1, viewerProfileId: 1 },
    { unique: true, name: 'profileId_1_viewerProfileId_1' },
  );
  await collection.createIndex(
    { viewedAt: 1 },
    { expireAfterSeconds: PROFILE_VIEW_RETENTION_SECONDS, name: 'viewedAt_1' },
  );
  await collection.createIndex(
    { profileId: 1, viewedAt: -1 },
    { name: 'profileId_1_viewedAt_-1' },
  );
  return { retentionSeconds: PROFILE_VIEW_RETENTION_SECONDS };
}

module.exports = {
  createProfileViewsRouter,
  ensureProfileViewIndexes,
  PROFILE_VIEW_LIMIT,
  PROFILE_VIEW_RETENTION_DAYS,
  PROFILE_VIEW_RETENTION_SECONDS,
  PROFILE_VIEW_WINDOW_MS,
  validProfileId,
  resolveIdentityAliases,
};
