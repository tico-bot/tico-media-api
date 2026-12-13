'use strict';

const CarteiraGrupo = require('../../models/CarteiraGrupo');
const { normalizarJid, resolveIdentityAliases } = require('../identity');

const GOLD_HISTORY_LIMITE = 50;

function assertJid(jid, nome) {
  if (!jid || typeof jid !== 'string' || !jid.trim()) {
    throw new TypeError(`carteira/prata: "${nome}" é obrigatório e deve ser uma string não vazia.`);
  }
}


function mesclarQuantidades(carteiras, campo) {
  const mesclado = {};
  for (const carteira of carteiras) {
    const inventario = carteira[campo];
    const entradas = inventario instanceof Map
      ? inventario.entries()
      : Object.entries(inventario || {});
    for (const [item, valor] of entradas) {
      const quantidade = Number(valor);
      if (Number.isFinite(quantidade) && quantidade > 0) {
        mesclado[item] = (mesclado[item] || 0) + quantidade;
      }
    }
  }
  return mesclado;
}

function equipamentoValido(carteiras, campo, inventario) {
  return carteiras.find(carteira =>
    carteira[campo] && inventario[carteira[campo]] > 0
  )?.[campo] ?? null;
}

function timestampOuZero(valor) {
  if (!valor) return 0;
  const timestamp = new Date(valor).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function valorMaisRecente(carteiras, campo) {
  const registro = carteiras.reduce((maisRecente, atual) =>
    timestampOuZero(atual[campo]) > timestampOuZero(maisRecente?.[campo])
      ? atual
      : maisRecente,
  null);
  return registro?.[campo] || null;
}

function ultimoRouboRegistrado(carteiras) {
  return carteiras
    .filter(carteira => carteira.lastRobbedBy)
    .sort((a, b) => timestampOuZero(b.lastRobbedAt) - timestampOuZero(a.lastRobbedAt))[0] || null;
}

async function resolverJidsEquivalentes(idWhatsApp) {
  const jidNorm = normalizarJid(idWhatsApp);
  if (!jidNorm) return [];
  return resolveIdentityAliases([jidNorm], { includeBrazilianVariants: true });
}

async function getCarteira(idWhatsApp, idGrupo) {
  assertJid(idWhatsApp, 'idWhatsApp');
  assertJid(idGrupo,    'idGrupo');

  const jidsBusca = await resolverJidsEquivalentes(idWhatsApp);
  const carteiras = await CarteiraGrupo.find({ idWhatsApp: { $in: jidsBusca }, idGrupo }).sort({ gold: -1, xp: -1 }).lean();

  if (carteiras.length > 0) {
    if (carteiras.length > 1) {
      const principal   = carteiras[0];
      const secundarias = carteiras.slice(1);
      const secIds      = secundarias.map(c => c._id);

      const maxGold  = Math.max(...carteiras.map(c => c.gold || 0));
      const maxXp    = Math.max(...carteiras.map(c => c.xp || 0));
      const maxMsgs  = Math.max(...carteiras.map(c => c.mensagens || 0));
      const maxQuiz  = Math.max(...carteiras.map(c => c.quizPoints || 0));
      const itensRoubo = mesclarQuantidades(carteiras, 'itensRoubo');
      const itensSec = mesclarQuantidades(carteiras, 'itensSec');
      const itensRouboBanco = mesclarQuantidades(carteiras, 'itensRouboBanco');
      const itensPets = mesclarQuantidades(carteiras, 'itensPets');
      const treinamentoPet = carteiras
        .map(c => c.petTraining)
        .filter(t => t?.trainingId && t?.endsAt)
        .sort((a, b) => timestampOuZero(b.startedAt) - timestampOuZero(a.startedAt))[0] || null;

      const empAtivo   = carteiras.find(c => c.emprestimo?.ativo)?.emprestimo;
      const petAtivo   = carteiras.find(c => c.pet?.name)?.pet;
      const petsMap = new Map();
      for (const carteira of carteiras) {
        for (const pet of [...(carteira.pets || []), ...(carteira.pet?.name ? [carteira.pet] : [])]) {
          if (!pet?.name) continue;
          const chave = pet.petId || `${pet.type || ''}|${pet.name}|${pet.capturedAt || ''}`;
          if (!petsMap.has(chave)) petsMap.set(chave, pet);
        }
      }
      const petsColecao = [...petsMap.values()];
      const abrigoAtivo = carteiras
        .filter(c => c.petShelter?.isSheltered && c.petShelter?.shelteredPet?.name)
        .sort((a, b) => timestampOuZero(b.petShelter.leftAt) - timestampOuZero(a.petShelter.leftAt))[0]
        ?.petShelter;
      const bancoAtivo = carteiras.find(c => (c.banco?.amount || 0) > 0)?.banco;
      const empregoEmpregado = carteiras.find(c => c.empregoAtual && c.empregoAtual !== 'desempregado');

      const updateSet = {
        gold: maxGold,
        xp: maxXp,
        mensagens: maxMsgs,
        quizPoints: maxQuiz,
        itensRoubo,
        equiparoubo: equipamentoValido(carteiras, 'equiparoubo', itensRoubo),
        itensSec,
        equiparsec: equipamentoValido(carteiras, 'equiparsec', itensSec),
        itensRouboBanco,
        equiparouboBanco: equipamentoValido(carteiras, 'equiparouboBanco', itensRouboBanco),
        itensPets,
      };

      // A fusão PN/LID não pode apagar estado dos cooldowns ou do sistema de roubo.
      for (const campo of ['ultimoRoubo', 'ultimoRouboBanco', 'prestoAte', 'imunidadeRouboAte', 'ultimaPolicia']) {
        const data = valorMaisRecente(carteiras, campo);
        if (data) updateSet[campo] = data;
      }

      // O autor, valor e data pertencem ao mesmo evento de roubo: manter o trio
      // do registo mais recente, sem misturar o ladrão de um evento com o valor de outro.
      const rouboRecente = ultimoRouboRegistrado(carteiras);
      if (rouboRecente) {
        updateSet.lastRobbedBy = rouboRecente.lastRobbedBy;
        updateSet.lastRobbedAmount = Math.max(0, Number(rouboRecente.lastRobbedAmount) || 0);
        updateSet.lastRobbedAt = rouboRecente.lastRobbedAt || null;
      }

      if (empAtivo) updateSet.emprestimo = empAtivo;
      if (treinamentoPet) updateSet.petTraining = treinamentoPet;
      if (petsColecao.length) updateSet.pets = petsColecao;
      if (petAtivo) {
        updateSet.pet = petAtivo;
        const petGuardado = abrigoAtivo?.shelteredPet;
        const mesmoPetNoAbrigo = petGuardado && (
          (petAtivo.petId && petGuardado.petId && petAtivo.petId === petGuardado.petId) ||
          (!petAtivo.petId && !petGuardado.petId && petAtivo.type === petGuardado.type && petAtivo.name === petGuardado.name && String(petAtivo.capturedAt || '') === String(petGuardado.capturedAt || ''))
        );
        updateSet.petShelter = abrigoAtivo && !mesmoPetNoAbrigo
          ? abrigoAtivo
          : { isSheltered: false, shelteredPet: null, leftAt: null };
      } else if (abrigoAtivo) {
        updateSet.pet = null;
        updateSet.petShelter = abrigoAtivo;
      }
      if (bancoAtivo) updateSet.banco = bancoAtivo;
      if (empregoEmpregado) {
        updateSet.empregoAtual             = empregoEmpregado.empregoAtual;
        updateSet.totalTrabalhosComSucesso = empregoEmpregado.totalTrabalhosComSucesso || 0;
        updateSet.ultimoTrabalho           = empregoEmpregado.ultimoTrabalho || null;
        updateSet.historicoSujo            = empregoEmpregado.historicoSujo || false;
        updateSet.demissaoVoluntariaAte    = empregoEmpregado.demissaoVoluntariaAte || null;
      }

      const unificada = await CarteiraGrupo.findByIdAndUpdate(
        principal._id,
        { $set: updateSet },
        { new: true }
      );
      if (!unificada) throw new Error('Não foi possível consolidar as carteiras PN/LID.');
      await CarteiraGrupo.deleteMany({ _id: { $in: secIds } });
      return unificada;
    }
    return carteiras[0];
  }

  const primaryJid = jidsBusca[0];
  const carteira = await CarteiraGrupo.findOneAndUpdate(
    { idWhatsApp: primaryJid, idGrupo },
    { $setOnInsert: { idWhatsApp: primaryJid, idGrupo } },
    { upsert: true, new: true }
  );
  return carteira;
}

async function alterarGold(idWhatsApp, idGrupo, valor, descricao = 'sistema', opts = {}) {
  assertJid(idWhatsApp, 'idWhatsApp');
  assertJid(idGrupo,    'idGrupo');

  const jidsBusca = await resolverJidsEquivalentes(idWhatsApp);

  if (typeof valor !== 'number' || isNaN(valor)) {
    throw new TypeError('carteira/prata.alterarGold: "valor" deve ser um número.');
  }


  const tipo     = valor >= 0 ? 'recebido' : 'gasto';
  const absValor = Math.abs(valor);
  const pushGoldHistory = {
    $push: {
      goldHistory: {
        $each:  [{ type: tipo, item: descricao.trim(), amount: absValor }],
        $slice: -GOLD_HISTORY_LIMITE,
      },
    },
  };

  if (valor >= 0) {
    const res = await CarteiraGrupo.updateMany(
      { idWhatsApp: { $in: jidsBusca }, idGrupo },
      { $inc: { gold: valor }, ...pushGoldHistory },
      opts.session ? { session: opts.session } : {}
    );
    if (res.matchedCount === 0) {
      const primaryJid = jidsBusca[0];
      await CarteiraGrupo.findOneAndUpdate(
        { idWhatsApp: primaryJid, idGrupo },
        { $inc: { gold: valor }, ...pushGoldHistory },
        { upsert: true, new: true, ...(opts.session ? { session: opts.session } : {}) }
      );
    }
    if (opts.session) {
      const carteiraSessao = await CarteiraGrupo.findOne({ idWhatsApp: { $in: jidsBusca }, idGrupo }).session(opts.session).lean();
      return carteiraSessao || { idWhatsApp: jidsBusca[0], idGrupo, gold: valor };
    }
    return getCarteira(idWhatsApp, idGrupo);
  }

  const atualizado = await CarteiraGrupo.findOneAndUpdate(
    { idWhatsApp: { $in: jidsBusca }, idGrupo, gold: { $gte: absValor } },
    { $inc: { gold: valor }, ...pushGoldHistory },
    { new: true, ...(opts.session ? { session: opts.session } : {}) }
  );

  if (!atualizado) {
    const carteira = await getCarteira(idWhatsApp, idGrupo);
    throw new RangeError(
      `carteira/prata.alterarGold: saldo insuficiente. Atual: ${carteira.gold} | Tentativa de débito: ${absValor}`
    );
  }

  return atualizado;
}

async function alterarGoldLocal(idWhatsApp, idGrupo, valor, descricao = 'sistema') {
  if (typeof valor !== 'number' || !Number.isSafeInteger(valor)) {
    throw new TypeError('carteira/prata.alterarGoldLocal: valor deve ser um inteiro seguro.');
  }
  return alterarGold(idWhatsApp, idGrupo, valor, descricao);
}

async function alterarGoldSeguro(idWhatsApp, idGrupo, valor, descricao = 'sistema') {
  if (valor >= 0) return { carteira: await alterarGold(idWhatsApp, idGrupo, valor, descricao), debitado: valor };

  const carteira   = await getCarteira(idWhatsApp, idGrupo);
  const saldoAtual = carteira.gold ?? 0;
  const debitado   = Math.min(saldoAtual, Math.abs(valor));
  if (debitado === 0) return { carteira, debitado: 0 };

  const carteiraAtualizada = await alterarGold(idWhatsApp, idGrupo, -debitado, descricao);
  return { carteira: carteiraAtualizada, debitado };
}

module.exports = { getCarteira, alterarGold, alterarGoldLocal, alterarGoldSeguro };