'use strict';

const express = require('express');

function createAdminBillingRouter(botBridge) {
  const router = express.Router();

  async function proxy(method, payload, res) {
    try {
      const result = await botBridge[method](payload);
      return res.json(result);
    } catch (error) {
      const status = Number(error?.statusCode);
      const safeStatus = [400, 409, 422, 503].includes(status) ? status : 502;
      return res.status(safeStatus).json({
        error: error?.message || 'O serviço de cobrança está temporariamente indisponível.',
      });
    }
  }

  router.post('/overview', async (req, res) => {
    return proxy('getBillingOverview', {}, res);
  });

  router.post('/payments', async (req, res) => {
    const payload = {
      status: typeof req.body?.status === 'string' ? req.body.status : 'all',
      kind: typeof req.body?.kind === 'string' ? req.body.kind : 'all',
      search: typeof req.body?.search === 'string' ? req.body.search.trim().slice(0, 100) : '',
      page: req.body?.page,
      limit: req.body?.limit,
    };
    return proxy('listBillingPayments', payload, res);
  });

  router.post('/subscriptions', async (req, res) => {
    const payload = {
      status: typeof req.body?.status === 'string' ? req.body.status : 'all',
      plan: typeof req.body?.plan === 'string' ? req.body.plan : 'all',
      search: typeof req.body?.search === 'string' ? req.body.search.trim().slice(0, 100) : '',
      page: req.body?.page,
      limit: req.body?.limit,
    };
    return proxy('listBillingSubscriptions', payload, res);
  });

  router.post('/payment-action', async (req, res) => {
    const requestId = String(req.body?.requestId || '').trim().toUpperCase();
    const action = String(req.body?.action || '').trim();
    if (!/^TK-[A-Z0-9]{8}$/.test(requestId) || !['approve', 'reject', 'resume'].includes(action)) {
      return res.status(400).json({ error: 'Código ou ação de pagamento inválida.' });
    }
    return proxy('runBillingPaymentAction', { requestId, action }, res);
  });

  return router;
}

module.exports = { createAdminBillingRouter };
