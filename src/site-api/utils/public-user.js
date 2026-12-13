'use strict';

const { normalizarJid, extrairNumero, validarNomeExibicao } = require('./identity');

function nomeExibicaoSeguro(usuario = {}, jid = '') {
  const ids = [jid, usuario.idWhatsApp].filter(Boolean);
  return [usuario.displayName, usuario.nome, usuario.username, usuario.name]
    .map(valor => validarNomeExibicao(valor, ids))
    .find(Boolean) || 'Participante';
}

function telefoneExibicaoSeguro(usuario = {}, jid = '') {
  const id = normalizarJid(jid || usuario.idWhatsApp) || '';
  if (id.endsWith('@s.whatsapp.net')) return extrairNumero(id) || '—';
  if (id.endsWith('@lid')) {
    const telefoneBanco = String(usuario.telefone || '').replace(/\D/g, '');
    const numeroLid = extrairNumero(id);
    if (telefoneBanco.length >= 8 && telefoneBanco.length <= 15 && telefoneBanco !== numeroLid) {
      return telefoneBanco;
    }
  }
  return '—';
}

function dadosPublicosUsuario(candidatos = [], fallbackJid = '') {
  const usuarios = candidatos.filter(Boolean);
  const ocultarTelefone = usuarios.some(usuario => usuario.mostrarTelefonePublico === false);
  const usuarioBio = usuarios.find(usuario => typeof usuario.bio === 'string' && usuario.bio.trim()) || {};
  const nome = usuarios
    .map(usuario => [usuario.displayName, usuario.nome, usuario.username]
      .map(valor => validarNomeExibicao(valor, [fallbackJid, usuario.idWhatsApp]))
      .find(Boolean))
    .find(Boolean) || null;
  const telefoneCandidato = usuarios
    .map(usuario => telefoneExibicaoSeguro(usuario, usuario.idWhatsApp))
    .find(valor => valor && valor !== '—');
  const telefoneFallback = telefoneExibicaoSeguro({}, fallbackJid);
  const telefone = !ocultarTelefone
    ? (telefoneCandidato || (telefoneFallback !== '—' ? telefoneFallback : null))
    : null;

  return {
    nome,
    bio: usuarioBio.bio ? usuarioBio.bio.trim().slice(0, 150) : null,
    telefone,
    telefoneOculto: ocultarTelefone,
  };
}

module.exports = {
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  dadosPublicosUsuario,
};
