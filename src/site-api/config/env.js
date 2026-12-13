'use strict';

function validateEnvironment(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const required = ['MONGO_URI', 'JWT_SECRET'];
  // MONGODB_SOCIAL_URI é opcional para manter os demais recursos disponíveis.
  for (const key of required) {
    if (!env[key] || !String(env[key]).trim()) {
      throw new Error('Variável obrigatória não configurada: ' + key);
    }
  }

  if (String(env.JWT_SECRET).length < 32) {
    throw new Error('JWT_SECRET deve conter pelo menos 32 caracteres.');
  }

  const bootstrapEmail = String(env.ADMIN_BOOTSTRAP_EMAIL || '').trim();
  const bootstrapPhone = String(env.ADMIN_BOOTSTRAP_PHONE || '').replace(/\D/g, '');
  if (!!bootstrapEmail !== !!bootstrapPhone) {
    throw new Error('ADMIN_BOOTSTRAP_EMAIL e ADMIN_BOOTSTRAP_PHONE devem ser configurados juntos.');
  }
  if (bootstrapEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(bootstrapEmail)) {
    throw new Error('ADMIN_BOOTSTRAP_EMAIL deve conter um email válido.');
  }

  if (production) {
    const productionRequired = ['BOT_INTERNAL_API_URL', 'BOT_BRIDGE_SECRET'];
    for (const key of productionRequired) {
      if (!env[key] || !String(env[key]).trim()) {
        throw new Error('Variável obrigatória para produção não configurada: ' + key);
      }
    }
    if (String(env.BOT_BRIDGE_SECRET).length < 32) {
      throw new Error('BOT_BRIDGE_SECRET deve conter pelo menos 32 caracteres.');
    }
    let botUrl;
    try { botUrl = new URL(env.BOT_INTERNAL_API_URL); } catch {}
    if (!botUrl || botUrl.protocol !== 'https:') {
      throw new Error('BOT_INTERNAL_API_URL deve usar HTTPS em produção.');
    }
  }
}

module.exports = { validateEnvironment };
