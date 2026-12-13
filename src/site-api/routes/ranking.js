'use strict';

const express = require('express');
const router = express.Router();
const {
  obterRankingGlobal,
  MAX_RANKING_LIMIT,
  DEFAULT_RANKING_LIMIT,
  SORT_FIELDS,
} = require('../services/ranking-service');

function validarLimite(valor) {
  if (valor === undefined) return DEFAULT_RANKING_LIMIT;
  if (!/^\d+$/.test(String(valor))) return null;
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0
    ? Math.min(numero, MAX_RANKING_LIMIT)
    : null;
}

router.get('/user/ranking', async (req, res) => {
  const sortBy = String(req.query.sort || 'xp').toLowerCase();
  const limit = validarLimite(req.query.limit);

  if (!SORT_FIELDS.includes(sortBy)) {
    return res.status(400).json({
      error: 'Critério de ordenação inválido.',
      allowedSorts: SORT_FIELDS,
    });
  }
  if (limit === null) {
    return res.status(400).json({
      error: 'O limite deve ser um número inteiro positivo.',
      maxLimit: MAX_RANKING_LIMIT,
    });
  }

  try {
    const result = await obterRankingGlobal({ limit, sortBy });
    res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
    return res.json(result);
  } catch (error) {
    console.error('[API] GET /user/ranking:', error);
    return res.status(500).json({ error: 'Não foi possível carregar o ranking.' });
  }
});

module.exports = router;
