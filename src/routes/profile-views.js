'use strict';

const express = require('express');
const { createAuthMiddleware, PROFILE_ID } = require('./avatar');

const RETENTION_DAYS = 10;
const RETENTION_SECONDS = RETENTION_DAYS * 24 * 60 * 60;
const RETENTION_MS = RETENTION_SECONDS * 1000;
const PAGE_LIMIT = 50;

function safeName(person = {}) {
  for (const value of [person.displayName, person.nome, person.username]) {
    if (typeof value !== 'string') continue;
    const name = value.trim().replace(/[\r\n]+/g, ' ');
    if (!name || name.length > 80) continue;
    if (/^@?\+?[\d\s().-]+$/.test(name)) continue;
    if (/^\d+@(s\.whatsapp\.net|lid)$/i.test(name)) continue;
    return name;
  }
  return 'Participante';
}

function normalizeJid(value) {
  if (typeof value !== 'string') return null;
  const jid = value.trim().toLowerCase();
  return /^(?:[0-9]{5,20}@s\.whatsapp\.net|[0-9]{5,30}@lid)$/.test(jid) ? jid : null;
}

function brazilianVariants(jid) {
  const normalized = normalizeJid(jid);
  if (!normalized?.endsWith('@s.whatsapp.net')) return [];
  const number = normalized.slice(0, -'@s.whatsapp.net'.length);
  const hasCountryCode = number.startsWith('55') && [12, 13].includes(number.length);
  const local = hasCountryCode ? number.slice(2) : number;
  if (![10, 11].includes(local.length)) return [normalized];

  const prefixes = hasCountryCode ? ['55', ''] : ['', '55'];
  const variants = new Set();
  for (const prefix of prefixes) {
    variants.add(prefix + local);
    const ddd = local.slice(0, 2);
    const subscriber = local.slice(2);
    if (subscriber.length === 8) variants.add(prefix + ddd + '9' + subscriber);
    if (subscriber.length === 9 && subscriber.startsWith('9')) {
      variants.add(prefix + ddd + subscriber.slice(1));
    }
  }
  return [...variants].map(value => value + '@s.whatsapp.net');
}

async function resolveIdentityAliases(idWhatsApp, lidMappingsCollection) {
  const initial = new Set([normalizeJid(idWhatsApp)].filter(Boolean));
  for (const jid of [...initial]) {
    for (const variant of brazilianVariants(jid)) initial.add(variant);
  }

  const pns = [...initial].filter(value => value.endsWith('@s.whatsapp.net'));
  const lids = [...initial].filter(value => value.endsWith('@lid'));
  if (!pns.length && !lids.length) return [...initial];

  const clauses = [];
  if (pns.length) clauses.push({ pn: { $in: pns } });
  if (lids.length) clauses.push({ lid: { $in: lids } });
  let rows = await lidMappingsCollection.find({ $or: clauses })
    .project({ lid: 1, pn: 1, _id: 0 })
    .toArray();

  // Ao partir apenas de um LID, verifica também todos os LIDs associados ao PN
  // encontrado. Um vínculo PN/LID ambíguo nunca deve unir contas diferentes.
  if (lids.length && !pns.length && rows.length) {
    const relatedPns = [...new Set(rows
      .map(row => normalizeJid(row?.pn))
      .filter(value => value?.endsWith('@s.whatsapp.net')))];
    if (relatedPns.length) {
      const relatedRows = await lidMappingsCollection.find({ pn: { $in: relatedPns } })
        .project({ lid: 1, pn: 1, _id: 0 })
        .toArray();
      rows = [...rows, ...relatedRows];
    }
  }

  const pairs = new Map();
  const lidsByPn = new Map();
  const pnsByLid = new Map();
  for (const row of rows) {
    const lid = normalizeJid(row?.lid);
    const pn = normalizeJid(row?.pn);
    if (!lid?.endsWith('@lid') || !pn?.endsWith('@s.whatsapp.net')) continue;
    pairs.set(lid + '|' + pn, { lid, pn });
    if (!lidsByPn.has(pn)) lidsByPn.set(pn, new Set());
    if (!pnsByLid.has(lid)) pnsByLid.set(lid, new Set());
    lidsByPn.get(pn).add(lid);
    pnsByLid.get(lid).add(pn);
  }

  for (const { lid, pn } of pairs.values()) {
    if (lidsByPn.get(pn)?.size !== 1 || pnsByLid.get(lid)?.size !== 1) continue;
    initial.add(lid);
    initial.add(pn);
    for (const variant of brazilianVariants(pn)) initial.add(variant);
  }
  return [...initial];
}

function createProfileViewsRouter({
  usersCollection,
  profileViewsCollection,
  userBlocksCollection,
  followsCollection,
  lidMappingsCollection,
  jwtSecret,
}) {
  const collections = [
    usersCollection,
    profileViewsCollection,
    userBlocksCollection,
    followsCollection,
    lidMappingsCollection,
  ];
  if (collections.some(collection => !collection) || !jwtSecret) {
    throw new TypeError('As coleções de perfil e a chave JWT são obrigatórias.');
  }

  const router = express.Router();
  const authenticate = createAuthMiddleware({ usersCollection, jwtSecret });

  function requireSocialAccount(req, res, next) {
    if (req.ticoAccount?.tokenType === 'profile') {
      return res.status(403).json({ error: 'Entre com sua conta para usar o histórico de visualizações.' });
    }
    return next();
  }

  router.get('/user/profile-views', authenticate, requireSocialAccount, async (req, res) => {
    try {
      const owner = await usersCollection.findOne(
        { idWhatsApp: req.ticoAccount.idWhatsApp },
        { projection: { idWhatsApp: 1, uid: 1, profileViewHistoryEnabled: 1 } },
      );
      if (!owner?.uid || !PROFILE_ID.test(String(owner.uid))) {
        return res.status(404).json({ error: 'Perfil não encontrado.' });
      }
      if (owner.profileViewHistoryEnabled === false) {
        return res.json({
          enabled: false,
          visitors: [],
          total: 0,
          retentionDays: RETENTION_DAYS,
          hasMore: false,
          nextOffset: null,
        });
      }

      const requestedOffset = Number.parseInt(req.query.offset || '0', 10);
      const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0
        ? Math.min(100000, requestedOffset)
        : 0;
      const now = new Date();
      const cutoff = new Date(now.getTime() - RETENTION_MS);
      const records = await profileViewsCollection.find({
        profileId: String(owner.uid).toLowerCase(),
        viewedAt: { $gte: cutoff, $lte: now },
      }).sort({ viewedAt: -1 }).skip(offset).limit(PAGE_LIMIT + 1).toArray();

      const hasMore = records.length > PAGE_LIMIT;
      const pageRecords = hasMore ? records.slice(0, PAGE_LIMIT) : records;
      const profileIds = [...new Set(pageRecords
        .map(item => String(item.viewerProfileId || '').toLowerCase())
        .filter(value => PROFILE_ID.test(value)))];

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
            profilePrivate: 1,
            avatarUpdatedAt: 1,
          },
        }).toArray()
        : [];

      const peopleByUid = new Map(people.map(person => [
        String(person.uid).toLowerCase(),
        person,
      ]));
      const whatsappIds = people.map(person => person.idWhatsApp).filter(Boolean);
      const blocks = whatsappIds.length
        ? await userBlocksCollection.find({
          $or: [
            { blockerId: { $in: whatsappIds }, blockedId: owner.idWhatsApp },
            { blockerId: owner.idWhatsApp, blockedId: { $in: whatsappIds } },
          ],
        }, { projection: { blockerId: 1, blockedId: 1 } }).toArray()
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
          name: safeName(person),
          avatarVersion: person.avatarUpdatedAt ? new Date(person.avatarUpdatedAt).getTime() : null,
          viewedAt: record.viewedAt,
        };
      }).filter(Boolean);

      return res.json({
        enabled: true,
        visitors,
        total: visitors.length,
        retentionDays: RETENTION_DAYS,
        hasMore,
        nextOffset: hasMore ? offset + PAGE_LIMIT : null,
      });
    } catch (error) {
      console.error('[Tico Media API] Falha ao carregar visualizações:', error?.name || 'Erro');
      return res.status(500).json({ error: 'Não foi possível carregar o histórico de visualizações.' });
    }
  });

  router.patch('/user/profile-views/privacy', authenticate, requireSocialAccount, async (req, res) => {
    const enabled = req.body?.profileViewHistoryEnabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'profileViewHistoryEnabled deve ser true ou false.' });
    }

    try {
      const ids = await resolveIdentityAliases(req.ticoAccount.idWhatsApp, lidMappingsCollection);
      const users = await usersCollection.find(
        { idWhatsApp: { $in: ids } },
        { projection: { uid: 1 } },
      ).toArray();
      const profileIds = [...new Set(users
        .map(user => String(user.uid || '').toLowerCase())
        .filter(value => PROFILE_ID.test(value)))];

      const updated = await usersCollection.updateMany(
        { idWhatsApp: { $in: ids } },
        { $set: { profileViewHistoryEnabled: enabled } },
      );
      if (!(updated.matchedCount ?? updated.n ?? 0)) {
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
        deletedCount = deleted.deletedCount || 0;
      }

      return res.json({
        profileViewHistoryEnabled: enabled,
        clearedHistory: !enabled,
        deletedCount,
      });
    } catch (error) {
      console.error('[Tico Media API] Falha ao atualizar privacidade do histórico:', error?.name || 'Erro');
      return res.status(500).json({ error: 'Não foi possível atualizar a privacidade do histórico.' });
    }
  });

  router.post('/user/profile/:username/view', authenticate, requireSocialAccount, async (req, res) => {
    try {
      const identifier = String(req.params.username || '').trim().toLowerCase();
      if (!/^(?:[a-z0-9_]{3,30}|[a-f0-9]{24})$/i.test(identifier)) {
        return res.status(400).json({ error: 'Nome de usuário inválido.' });
      }

      const target = await usersCollection.findOne(
        /^[a-f0-9]{24}$/i.test(identifier)
          ? { uid: identifier }
          : { username: identifier },
        { projection: { idWhatsApp: 1, uid: 1, profilePrivate: 1, profileViewHistoryEnabled: 1 } },
      );
      if (!target?.uid || !PROFILE_ID.test(String(target.uid))) {
        return res.status(404).json({ error: 'Perfil não encontrado.' });
      }
      const viewer = await usersCollection.findOne(
        { idWhatsApp: req.ticoAccount.idWhatsApp },
        { projection: { idWhatsApp: 1, uid: 1, profileViewHistoryEnabled: 1 } },
      );
      if (!viewer?.uid || !PROFILE_ID.test(String(viewer.uid))) {
        return res.status(404).json({ error: 'Seu perfil não está disponível para registrar visitas.' });
      }
      const targetId = String(target.uid).toLowerCase();
      const viewerId = String(viewer.uid).toLowerCase();
      if (viewerId === targetId) return res.json({ recorded: false });
      if (viewer.profileViewHistoryEnabled === false || target.profileViewHistoryEnabled === false) {
        return res.json({ recorded: false });
      }

      const blocks = await userBlocksCollection.find({
        $or: [
          { blockerId: viewer.idWhatsApp, blockedId: target.idWhatsApp },
          { blockerId: target.idWhatsApp, blockedId: viewer.idWhatsApp },
        ],
      }).limit(1).toArray();
      if (blocks.length) return res.json({ recorded: false });

      if (target.profilePrivate === true) {
        const accepted = await followsCollection.findOne({
          followerId: viewer.idWhatsApp,
          followingId: target.idWhatsApp,
          status: 'accepted',
        }, { projection: { _id: 1 } });
        if (!accepted) return res.json({ recorded: false });
      }

      await profileViewsCollection.updateOne(
        { profileId: targetId, viewerProfileId: viewerId },
        { $set: { viewedAt: new Date() } },
        { upsert: true },
      );
      return res.json({ recorded: true });
    } catch (error) {
      console.error('[Tico Media API] Falha ao registrar visualização:', error?.name || 'Erro');
      return res.status(500).json({ error: 'Não foi possível registrar esta visualização.' });
    }
  });

  return router;
}

async function ensureProfileViewIndexes(collection) {
  if (!collection) throw new TypeError('A coleção profileviews é obrigatória.');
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
  if (ttlIndex && Number(ttlIndex.expireAfterSeconds) !== RETENTION_SECONDS) {
    await collection.dropIndex(ttlIndex.name);
  }

  await collection.createIndex(
    { profileId: 1, viewerProfileId: 1 },
    { unique: true, name: 'profileId_1_viewerProfileId_1' },
  );
  await collection.createIndex(
    { viewedAt: 1 },
    { expireAfterSeconds: RETENTION_SECONDS, name: 'viewedAt_1' },
  );
  await collection.createIndex(
    { profileId: 1, viewedAt: -1 },
    { name: 'profileId_1_viewedAt_-1' },
  );
  return { retentionDays: RETENTION_DAYS, retentionSeconds: RETENTION_SECONDS };
}

module.exports = {
  createProfileViewsRouter,
  ensureProfileViewIndexes,
  RETENTION_DAYS,
  RETENTION_SECONDS,
};
