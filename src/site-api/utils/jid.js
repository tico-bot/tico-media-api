'use strict';

/**
 * Separa um JID em { userPart, domain }, já removendo o sufixo de
 * dispositivo (ex: ":12") do userPart. Helper interno compartilhado por
 * normalizarJid() e extrairNumero() para que as duas funções nunca possam
 * divergir sobre "como" um JID é dividido — só sobre "o que fazer" com
 * cada parte.
 *
 * @param {*} rawJid - valor a validar/dividir; qualquer coisa que não seja
 *   uma string não vazia é tratada como inválida.
 * @returns {{ userPart: string, domain: string } | null}
 */
function splitJid(rawJid) {
  if (typeof rawJid !== 'string') return null;

  const jid = rawJid.trim().toLowerCase();
  if (!jid) return null;

  const separator = jid.indexOf('@');
  if (separator <= 0 || separator !== jid.lastIndexOf('@')) return null;

  let userPart = jid.slice(0, separator);
  const domain = jid.slice(separator + 1);
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(domain)) return null;

  // Só removemos o identificador de dispositivo quando o sufixo é numérico.
  const deviceSeparator = userPart.lastIndexOf(':');
  if (deviceSeparator >= 0) {
    const deviceId = userPart.slice(deviceSeparator + 1);
    if (!/^\d+$/.test(deviceId)) return null;
    userPart = userPart.slice(0, deviceSeparator);
  }

  if (!userPart || !/^[a-z0-9._-]+$/.test(userPart)) return null;
  return { userPart, domain };
}

/**
 * Normaliza um JID de remetente para uso como identidade (idWhatsApp).
 * Regras:
 * - Sempre lowercase.
 * - Remove sufixo de dispositivo (ex: "5511999:12@s.whatsapp.net" → "5511999@s.whatsapp.net").
 * - NUNCA troca o domínio (@s.whatsapp.net / @lid) por outro.
 *   Um "@lid" continua "@lid" — não existe conversão segura de @lid
 *   para número de telefone sem o mapeamento oficial do WhatsApp.
 *
 * Entradas inválidas (não-string, vazias, sem "@", ou só espaços) retornam
 * null em vez de lançar exceção — chamadores devem tratar null como
 * "remetente não identificável" e abortar a operação, nunca assumir que
 * o retorno é sempre uma string.
 *
 * @param {*} rawJid
 * @returns {string|null}
 */
function normalizarJid(rawJid) {
  const parsed = splitJid(typeof rawJid === 'string' ? rawJid.toLowerCase() : rawJid);
  if (!parsed) return null;

  return `${parsed.userPart}@${parsed.domain}`;
}

/**
 * Extrai apenas os dígitos do JID — usado para exibir "@numero" em
 * mentions. Funciona tanto para @s.whatsapp.net quanto @lid.
 *
 * ⚠️ Não usar com JIDs de grupo (@g.us). O formato de grupo é
 * "digitos-digitos@g.us" (dois números separados por hífen); remover
 * tudo que não é dígito funde os dois números num só, produzindo uma
 * menção incorreta em silêncio. Esta função assume um JID de usuário
 * individual (@s.whatsapp.net ou @lid).
 *
 * @param {*} jid
 * @returns {string} string de dígitos, ou '' se a entrada for inválida
 *   ou for identificável como JID de grupo (contém '-' na parte do usuário).
 */
function extrairNumero(jid) {
  const parsed = splitJid(jid);
  if (!parsed) return '';

  if (parsed.userPart.includes('-')) return ''; // provável JID de grupo — não extrair

  return parsed.userPart.replace(/\D/g, '');
}


/**
 * Normaliza um identificador de usuário informado manualmente.
 * Aceita telefone numérico sem domínio, PN (@s.whatsapp.net) ou LID (@lid).
 * Rejeita JIDs opacos/hexadecimais para impedir carteiras órfãs com IDs que
 * parecem telefones apenas porque os caracteres não numéricos foram removidos.
 *
 * @param {*} rawJid
 * @returns {string|null}
 */
/**
 * Normaliza um campo cuja semântica já define o domínio do JID.
 * Útil para participant.pn / participant.lid quando a biblioteca omite o domínio.
 */
function normalizarJidComDominio(rawJid, domain) {
  if (!['s.whatsapp.net', 'lid'].includes(domain) || typeof rawJid !== 'string') return null;
  const value = rawJid.trim().toLowerCase();
  if (!value) return null;
  if (value.includes('@')) {
    const normalized = normalizarJid(value);
    if (!normalized || normalized.split('@')[1] !== domain) return null;
    return normalizarJidUsuario(normalized);
  }
  if (!/^\d+$/.test(value)) return null;
  return normalizarJidUsuario(`${value}@${domain}`);
}

function normalizarJidUsuario(rawJid) {
  if (typeof rawJid !== 'string') return null;
  const valor = rawJid.trim().toLowerCase();
  if (!valor) return null;

  const jid = valor.includes('@')
    ? normalizarJid(valor)
    : (/^\d+$/.test(valor) ? `${valor}@s.whatsapp.net` : null);
  if (!jid) return null;

  const parsed = splitJid(jid);
  if (!parsed || !['s.whatsapp.net', 'lid'].includes(parsed.domain)) return null;
  if (!/^\d+$/.test(parsed.userPart)) return null;
  const minLength = 7;
  const maxLength = parsed.domain === 'lid' ? 20 : 15;
  if (parsed.userPart.length < minLength || parsed.userPart.length > maxLength) return null;

  return `${parsed.userPart}@${parsed.domain}`;
}

module.exports = { normalizarJid, extrairNumero, normalizarJidUsuario, normalizarJidComDominio };