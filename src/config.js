import path from 'node:path'
import process from 'node:process'

const bool = (v, d = false) =>
  v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase())

const int = (v, d) => {
  const n = parseInt(v, 10)
  return Number.isFinite(n) ? n : d
}

export const digits = (s) => String(s ?? '').replace(/[^0-9]/g, '')

/** WhatsApp sticker profiles. normal = the everyday sticker, max = the biggest WhatsApp accepts. */
export const PROFILES = {
  normal: { name: 'normal', maxBytes: 500 * 1024, maxSeconds: 6, label: 'عادي' },
  max: { name: 'max', maxBytes: 990 * 1024, maxSeconds: 10, label: 'max' }
}

export const config = {
  // His own number: everything he sends is trusted, plus these numbers may use the bot.
  ownerNumbers: (process.env.OWNER_NUMBERS || '201500351895').split(',').map(digits).filter(Boolean),
  allowedNumbers: (process.env.ALLOWED_NUMBERS || '').split(',').map(digits).filter(Boolean),
  allowGroups: bool(process.env.ALLOW_GROUPS, true),

  commands: (process.env.COMMANDS || 'صوت,استيكر,voice,sticker')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // picture from one message, sound from another
  composeCommands: (process.env.COMPOSE_COMMANDS || 'ركب,compose,دمج')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  // 'qr' shows a QR to scan, 'code' prints an 8-character code to type in WhatsApp > Linked devices
  pairingMode: (process.env.PAIRING_MODE || 'qr').toLowerCase(),
  phoneNumber: digits(process.env.PHONE_NUMBER || process.env.OWNER_NUMBERS || '201500351895'),

  authDir: process.env.AUTH_DIR || path.resolve('auth'),
  authB64: process.env.AUTH_B64 || '',
  authFile: process.env.AUTH_FILE || '',
  // Render Key Value (Redis): keeps the session across restarts on a host with no disk
  redisUrl: process.env.REDIS_URL || process.env.KEY_VALUE_URL || '',
  sessionExport: bool(process.env.SESSION_EXPORT, true),

  port: int(process.env.PORT, 3000),
  qrToken: process.env.QR_TOKEN || '',

  profile: PROFILES[process.env.STICKER_PROFILE] ? PROFILES[process.env.STICKER_PROFILE] : PROFILES.normal,
  // 'fast' trades a little smoothness for speed on a 0.1-CPU free host
  speed: (process.env.STICKER_SPEED || (process.env.RENDER ? 'fast' : 'normal')).toLowerCase(),
  sendVoiceNote: bool(process.env.SEND_VOICE_NOTE, false),

  logLevel: process.env.LOG_LEVEL || 'info',
  maxConcurrent: int(process.env.MAX_CONCURRENT, process.env.RENDER ? 1 : 2),
  minSeconds: 1
}
