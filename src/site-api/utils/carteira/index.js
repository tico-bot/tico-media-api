'use strict';

const { getCarteira, alterarGold } = require('./prata');
const { transferirGold } = require('./transferencia');
const { formatarNumeroBR } = require('../numberFormat');

function formatarSaldo(valor) {
  return String(formatarNumeroBR(valor)) + ' prata';
}

module.exports = { getCarteira, alterarGold, transferirGold, formatarSaldo };
