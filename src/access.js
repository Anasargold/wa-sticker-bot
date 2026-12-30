import { jidNormalizedUser } from 'baileys'

export const numberFromJid = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '')

/**
 * Every handle a message could identify its sender by: the participant in a group,
 * the chat in a DM, and the LID/PN alternatives WhatsApp may send instead of the number.
 */
export function senderHandles(msg, selfId) {
  if (msg.key.fromMe) return [jidNormalizedUser(selfId || '')].filter(Boolean)
  const handles = [
    msg.key.participant,
    msg.key.participantAlt,
    msg.key.participantPn,
    msg.key.remoteJid,
    msg.key.remoteJidAlt
  ]
  return [...new Set(handles.filter(Boolean))]
}

export function isAllowed(msg, { ownerNumbers, allowedNumbers }, selfId) {
  if (msg.key.fromMe) return true // his own account, from his own phone
  const allow = new Set([...ownerNumbers, ...allowedNumbers])
  return senderHandles(msg, selfId).some((jid) => allow.has(numberFromJid(jid)))
}
