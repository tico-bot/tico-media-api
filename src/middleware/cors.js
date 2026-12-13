'use strict';

const METHODS = 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS';
const HEADERS = 'Content-Type, Authorization, x-contas-key, x-contas-token, x-ticobox-caption';

function createCorsMiddleware(origins = []) {
  const allowed = new Set(origins.map(value => String(value).replace(/\/+$/, '')));

  return function corsMiddleware(req, res, next) {
    const origin = req.headers.origin;
    if (!origin) {
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      return next();
    }

    const normalized = String(origin).replace(/\/+$/, '');
    if (!allowed.has(normalized)) {
      if (req.method === 'OPTIONS') return res.sendStatus(403);
      return next();
    }

    res.setHeader('Access-Control-Allow-Origin', normalized);
    res.setHeader('Access-Control-Allow-Methods', METHODS);
    res.setHeader('Access-Control-Allow-Headers', HEADERS);
    res.setHeader('Access-Control-Max-Age', '600');
    res.setHeader('Vary', 'Origin');

    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  };
}

module.exports = { createCorsMiddleware };
