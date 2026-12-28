'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { createAdminBillingRouter } = require('./api.admin-billing');

let server;
let baseUrl;
let calls;
let bridge;

test.before(async () => {
  calls = [];
  bridge = {
    getBillingOverview: async payload => {
      calls.push(['overview', payload]);
      return { pendingPayments: 2 };
    },
    listBillingPayments: async payload => {
      calls.push(['payments', payload]);
      return { items: [], total: 0 };
    },
    listBillingSubscriptions: async payload => {
      calls.push(['subscriptions', payload]);
      return { items: [], total: 0 };
    },
    runBillingPaymentAction: async payload => {
      calls.push(['action', payload]);
      return { ok: true, requestId: payload.requestId, status: 'approved' };
    },
  };

  const app = express();
  app.use(express.json());
  app.use('/admin/billing', createAdminBillingRouter(bridge));
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port + '/admin/billing';
});

test.after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

async function request(endpoint, body) {
  return fetch(baseUrl + '/' + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
}

test('encaminha o resumo ao serviço de cobrança do bot', async () => {
  const response = await request('overview');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { pendingPayments: 2 });
  assert.deepEqual(calls.at(-1), ['overview', {}]);
});

test('normaliza filtros e limita o texto de pesquisa', async () => {
  const paymentResponse = await request('payments', {
    status: 'pending_review',
    kind: 'renewal',
    search: '  cliente  ',
    page: 2,
    limit: 20,
    unexpected: 'discard',
  });
  assert.equal(paymentResponse.status, 200);
  assert.deepEqual(calls.at(-1), ['payments', {
    status: 'pending_review', kind: 'renewal', search: 'cliente', page: 2, limit: 20,
  }]);

  const subscriptionResponse = await request('subscriptions', {
    status: 'active',
    plan: 'support',
    search: 'grupo',
  });
  assert.equal(subscriptionResponse.status, 200);
  assert.deepEqual(calls.at(-1), ['subscriptions', {
    status: 'active', plan: 'support', search: 'grupo',
    page: undefined, limit: undefined,
  }]);
});

test('rejeita acções malformadas antes de chamar o bot', async () => {
  const before = calls.length;
  const response = await request('payment-action', {
    requestId: 'not-a-payment', action: 'approve',
  });
  assert.equal(response.status, 400);
  assert.equal(calls.length, before);
});

test('encaminha apenas aprovar ou recusar com código de pagamento válido', async () => {
  const response = await request('payment-action', {
    requestId: 'tk-a1b2c3d4', action: 'approve',
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true, requestId: 'TK-A1B2C3D4', status: 'approved',
  });
  assert.deepEqual(calls.at(-1), ['action', {
    requestId: 'TK-A1B2C3D4', action: 'approve',
  }]);
});

test('encaminha retomada de ativação e rejeita ações desconhecidas', async () => {
  const response = await request('payment-action', { requestId: 'tk-a1b2c3d4', action: 'resume' });
  assert.equal(response.status, 200);
  assert.deepEqual(calls.at(-1), ['action', { requestId: 'TK-A1B2C3D4', action: 'resume' }]);
  const before = calls.length;
  assert.equal((await request('payment-action', { requestId: 'TK-A1B2C3D4', action: 'automatic-pix' })).status, 400);
  assert.equal(calls.length, before);
});

test('preserva conflitos do processamento de cobrança', async () => {
  bridge.runBillingPaymentAction = async () => {
    const error = new Error('Este pagamento já foi analisado.');
    error.statusCode = 409;
    throw error;
  };
  const response = await request('payment-action', {
    requestId: 'TK-A1B2C3D4', action: 'approve',
  });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /já foi analisado/);
});

test('usa 502 para falhas inesperadas da ponte', async () => {
  bridge.getBillingOverview = async () => {
    const error = new Error('erro interno sensível');
    error.statusCode = 500;
    throw error;
  };
  const response = await request('overview');
  assert.equal(response.status, 502);
});

test('admin billing routes are mounted behind admin authentication', () => {
  const api = fs.readFileSync(path.join(__dirname, 'api.js'), 'utf8');
  assert.ok(api.includes("router.use('/admin/billing', adminAuth, createAdminBillingRouter(botBridge));"));
});
