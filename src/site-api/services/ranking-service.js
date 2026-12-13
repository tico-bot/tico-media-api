'use strict';

const Usuario = require('../models/Usuario');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const { resolveIdentityMappings, resolveCanonicalUserId, validarNomeExibicao } = require('../utils/identity');
const { dadosPublicosUsuario } = require('../utils/public-user');
const profileAvatarStore = require('./profile-avatar-store');

const MAX_RANKING_LIMIT = 200;
const DEFAULT_RANKING_LIMIT = 100;
const SORT_FIELDS = Object.freeze(['xp', 'gold', 'mensagens']);

function normalizarNumero(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) ? Math.max(0, numero) : 0;
}

function calcularProgressoXp(xp) {
  const valor = normalizarNumero(xp);
  const level = CarteiraGrupo.levelFromXp(valor);
  const xpInicioNivel = CarteiraGrupo.xpParaLevel(level);
  const xpProximoNivel = CarteiraGrupo.xpParaLevel(level + 1);
  const intervalo = Math.max(1, xpProximoNivel - xpInicioNivel);
  const xpNoNivel = Math.max(0, valor - xpInicioNivel);

  return {
    level,
    xpInicioNivel,
    xpProximoNivel,
    xpRestante: Math.max(0, xpProximoNivel - valor),
    xpProgresso: Math.min(100, Math.floor((xpNoNivel / intervalo) * 100)),
  };
}

function compararRanking(a, b, sortBy) {
  const diferencaPrincipal = normalizarNumero(b[sortBy]) - normalizarNumero(a[sortBy]);
  if (diferencaPrincipal) return diferencaPrincipal;

  for (const campo of SORT_FIELDS) {
    if (campo === sortBy) continue;
    const diferenca = normalizarNumero(b[campo]) - normalizarNumero(a[campo]);
    if (diferenca) return diferenca;
  }

  const porNome = a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' });
  return porNome || a._key.localeCompare(b._key);
}

/**
 * Gera a classificação global a partir das carteiras de todos os grupos.
 * Os dados são consolidados antes da ordenação para que XP, Prata e mensagens
 * tenham posições correctas, inclusive quando existem contadores legados no
 * documento global do usuário.
 */
async function construirRankingBase() {
  const matchGrupo = { $match: { idGrupo: { $regex: /@g\.us$/ } } };

  const [agregados, totaisGlobais, totaisMensagensUsuario] = await Promise.all([
    CarteiraGrupo.aggregate([
      matchGrupo,
      {
        $group: {
          _id: '$idWhatsApp',
          xp: { $sum: '$xp' },
          gold: { $sum: '$gold' },
          mensagens: { $sum: '$mensagens' },
        },
      },
    ]),
    CarteiraGrupo.aggregate([
      matchGrupo,
      {
        $group: {
          _id: null,
          totalMensagens: { $sum: '$mensagens' },
          totalUsuarios: { $addToSet: '$idWhatsApp' },
        },
      },
    ]),
    Usuario.aggregate([
      {
        $group: {
          _id: null,
          totalMensagens: { $sum: { $ifNull: ['$mensagens', 0] } },
        },
      },
    ]),
  ]);

  const jids = agregados.map(item => item._id).filter(id => typeof id === 'string' && id);
  const lidMaps = await resolveIdentityMappings(jids);
  const lidParaPn = Object.fromEntries(lidMaps.map(({ lid, pn }) => [lid, pn]));
  const pnParaLid = Object.fromEntries(lidMaps.map(({ pn, lid }) => [pn, lid]));
  const todosJidsBusca = [...new Set([...jids, ...Object.values(lidParaPn), ...Object.values(pnParaLid)])];

  const [usuarios, carteirasNome] = await Promise.all([
    todosJidsBusca.length
      ? Usuario.find({ idWhatsApp: { $in: todosJidsBusca } })
        .select('idWhatsApp uid nome displayName username mensagens telefone bio mostrarTelefonePublico profilePrivate avatarUpdatedAt')
        .lean()
      : [],
    jids.length
      ? CarteiraGrupo.find({ idWhatsApp: { $in: jids }, nome: { $exists: true, $ne: null } })
        .select('idWhatsApp nome')
        .lean()
      : [],
  ]);

  const usuariosMap = Object.fromEntries(usuarios.map(usuario => [usuario.idWhatsApp, usuario]));
  const usersByJid = new Map(usuarios.map(usuario => [usuario.idWhatsApp, usuario]));
  const nomesMap = Object.fromEntries(carteirasNome.map(carteira => [carteira.idWhatsApp, carteira.nome]));

  const rankingCompleto = await Promise.all(agregados.map(async item => {
    const pn = item._id?.endsWith('@lid')
      ? lidParaPn[item._id]
      : (item._id?.endsWith('@s.whatsapp.net') ? item._id : null);
    const lid = item._id?.endsWith('@lid') ? item._id : (pn ? pnParaLid[pn] : null);
    const candidatos = [
      usuariosMap[item._id],
      pn ? usuariosMap[pn] : null,
      lid ? usuariosMap[lid] : null,
    ].filter(Boolean);
    const publico = dadosPublicosUsuario(candidatos, pn || item._id);
    // Usa a mesma regra central de identidade aplicada pelo bot e pelo painel.
    // Os vínculos e perfis já carregados são reutilizados para evitar consultas por participante.
    const canonicalUserId = await resolveCanonicalUserId(item._id, {
      identityMappings: lidMaps,
      usersByJid,
    });
    const perfilCanonico = usuariosMap[canonicalUserId] || null;
    const xp = normalizarNumero(item.xp);
    const gold = normalizarNumero(item.gold);
    const mensagens = Math.max(
      normalizarNumero(item.mensagens),
      ...candidatos.map(usuario => normalizarNumero(usuario.mensagens)),
    );
    const progressao = calcularProgressoXp(xp);

    return {
      _key: item._id,
      username: perfilCanonico?.username || null,
      profileId: perfilCanonico?.uid || null,
      avatarVersion: perfilCanonico?.avatarUpdatedAt
        ? new Date(perfilCanonico.avatarUpdatedAt).getTime()
        : null,
      nome: publico.nome || validarNomeExibicao(nomesMap[item._id], [item._id]) || 'Anônimo',
      telefone: publico.telefone,
      telefoneOculto: publico.telefoneOculto,
      bio: publico.bio,
      xp,
      gold,
      mensagens,
      level: progressao.level,
      xpInicioNivel: progressao.xpInicioNivel,
      xpProximoNivel: progressao.xpProximoNivel,
      xpRestante: progressao.xpRestante,
      xpProgresso: progressao.xpProgresso,
    };
  }));

  // Recupera os metadados de avatar uma única vez para toda a classificação.
  // A ordenação e o limite são aplicados depois, em memória, para reutilizar
  // esta base ao alternar entre XP, Prata e mensagens.
  const avatarMetadata = await profileAvatarStore.listMetadata(
    rankingCompleto.map(usuario => usuario.profileId).filter(Boolean),
  ).catch(() => new Map());
  const ranking = rankingCompleto.map(usuario => {
    const avatar = avatarMetadata.get(usuario.profileId);
    return {
      ...usuario,
      avatarAvailable: Boolean(avatar),
      avatarVersion: avatar?.updatedAt ? new Date(avatar.updatedAt).getTime() : null,
    };
  });

  const totalCarteiras = totaisGlobais[0] || {};
  const totalMensagens = Math.max(
    normalizarNumero(totaisMensagensUsuario[0]?.totalMensagens),
    normalizarNumero(totalCarteiras.totalMensagens),
  );

  return {
    ranking,
    total: Number(totalCarteiras.totalUsuarios?.length) || agregados.length,
    totalMensagens,
    atualizadoEm: new Date().toISOString(),
  };
}

const RANKING_CACHE_TTL_MS = 30 * 1000;
const RANKING_CACHE_STALE_MS = 3 * 60 * 1000;
let rankingBaseCache = null;
let rankingBasePromise = null;

function atualizarRankingBase() {
  if (rankingBasePromise) return rankingBasePromise;
  rankingBasePromise = construirRankingBase()
    .then(data => {
      const now = Date.now();
      rankingBaseCache = {
        data,
        expiresAt: now + RANKING_CACHE_TTL_MS,
        staleUntil: now + RANKING_CACHE_STALE_MS,
      };
      return data;
    })
    .finally(() => { rankingBasePromise = null; });
  return rankingBasePromise;
}

async function obterRankingGlobal({ limit = DEFAULT_RANKING_LIMIT, sortBy = 'xp' } = {}) {
  const now = Date.now();
  let base;

  if (rankingBaseCache && rankingBaseCache.expiresAt > now) {
    base = rankingBaseCache.data;
  } else if (rankingBaseCache && rankingBaseCache.staleUntil > now) {
    // Entrega a última classificação imediatamente enquanto uma só requisição
    // atualiza a base no servidor. Uma falha mantém os dados anteriores.
    base = rankingBaseCache.data;
    atualizarRankingBase().catch(error => {
      console.error('[Ranking] Não foi possível atualizar o cache:', error?.message || error);
    });
  } else {
    base = await atualizarRankingBase();
  }

  const ranking = base.ranking
    .slice()
    .sort((a, b) => compararRanking(a, b, sortBy))
    .slice(0, limit)
    .map(({ _key, ...usuario }, index) => ({ ...usuario, posicao: index + 1 }));

  return {
    ranking,
    total: base.total,
    totalMensagens: base.totalMensagens,
    atualizadoEm: base.atualizadoEm,
    sortBy,
    limit,
  };
}

function limparCacheRankingGlobal() {
  rankingBaseCache = null;
}

module.exports = {
  obterRankingGlobal,
  MAX_RANKING_LIMIT,
  DEFAULT_RANKING_LIMIT,
  SORT_FIELDS,
  limparCacheRankingGlobal,
};
