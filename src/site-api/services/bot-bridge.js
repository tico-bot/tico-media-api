'use strict';

const crypto = require('node:crypto');

function createBridgeError(message, code, statusCode) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode || 502;
  return error;
}

function getConfiguration() {
  const rawUrl = process.env.BOT_INTERNAL_API_URL;
  const secret = process.env.BOT_BRIDGE_SECRET;
  if (!rawUrl || !secret || secret.length < 32) {
    throw createBridgeError('Canal interno do bot não configurado.', 'BOT_BRIDGE_NOT_CONFIGURED', 503);
  }

  let baseUrl;
  try {
    baseUrl = new URL(rawUrl.endsWith('/') ? rawUrl : rawUrl + '/');
  } catch {
    throw createBridgeError('Endereço interno do bot inválido.', 'BOT_BRIDGE_NOT_CONFIGURED', 503);
  }

  const production = process.env.NODE_ENV === 'production';
  if ((production && baseUrl.protocol !== 'https:') ||
      (!['https:', 'http:'].includes(baseUrl.protocol)) ||
      baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash ||
      !baseUrl.pathname.replace(/\/+$/, '').endsWith('/internal/bot')) {
    throw createBridgeError('Endereço interno do bot não permitido.', 'BOT_BRIDGE_NOT_CONFIGURED', 503);
  }

  return { baseUrl, secret };
}

function hash(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

async function request(endpoint, payload = {}) {
  const { baseUrl, secret } = getConfiguration();
  const url = new URL(endpoint, baseUrl);
  if (url.origin !== baseUrl.origin || !url.pathname.startsWith(baseUrl.pathname)) {
    throw createBridgeError('Destino interno inválido.', 'BOT_BRIDGE_INVALID_URL', 500);
  }

  const timestamp = String(Date.now());
  const nonce = crypto.randomBytes(18).toString('base64url');
  const body = JSON.stringify(payload);
  const canonical = [
    timestamp,
    nonce,
    'POST',
    url.pathname,
    hash(body),
  ].join('\n');
  const signature = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tico-Timestamp': timestamp,
        'X-Tico-Nonce': nonce,
        'X-Tico-Signature': signature,
      },
      body,
      signal: AbortSignal.timeout(endpoint === 'send-image-message' ? 45000 : 10000),
    });
  } catch {
    throw createBridgeError('Serviço do bot indisponível.', 'BOT_BRIDGE_UNAVAILABLE', 503);
  }

  let result = {};
  try {
    result = await response.json();
  } catch {
    result = {};
  }

  if (!response.ok) {
    const economy = endpoint === 'economy/correction';
    const accepted = economy ? [400, 403, 404, 409, 422, 503] : [400, 409, 422, 503];
    const status = accepted.includes(response.status) ? response.status : 502;
    const message = (economy && accepted.includes(status)) || status === 409 || status === 422
      ? (typeof result.error === 'string' && result.error.length <= 240 ? result.error : 'A operação não pôde ser concluída pelo serviço do bot.')
      : 'O serviço do bot recusou ou não concluiu a operação.';
    throw createBridgeError(message, 'BOT_BRIDGE_REMOTE_ERROR', status);
  }
  return result;
}

async function assertAvailable({ image = false } = {}) {
  const result = await request('status', {});
  if (result.online !== true) {
    throw createBridgeError('O bot não está conectado ao WhatsApp.', 'BOT_BRIDGE_OFFLINE', 503);
  }
  if (image && result.imageBroadcast !== true) {
    throw createBridgeError('O bot ainda não está preparado para enviar imagens em comunicados.', 'BOT_BRIDGE_IMAGE_UNAVAILABLE', 503);
  }
  return true;
}

module.exports = {
  assertAvailable,
  previewMessage: payload => request('preview-message', payload),
  sendMessage: payload => request('send-message', payload),
  sendImageMessage: payload => request('send-image-message', payload),
  removeGroupMember: payload => request('remove-member', payload),
  synchronizeGroups: () => request('sync-groups', {}),
  invalidateGroupConfigCache: payload => request('invalidate-group-config', payload),
  setWelcome: payload => request('set-welcome', payload),
  getBillingOverview: () => request('billing/overview', {}),
  listBillingPayments: payload => request('billing/payments', payload),
  listBillingSubscriptions: payload => request('billing/subscriptions', payload),
  runBillingPaymentAction: payload => request('billing/payment-action', payload),
  runEconomyCorrection: payload => request('economy/correction', payload),
};
