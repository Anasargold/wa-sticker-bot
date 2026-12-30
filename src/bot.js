import fs from 'node:fs/promises'
import path from 'node:path'
import {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  getContentType,
  makeWASocket,
  normalizeMessageContent,
  useMultiFileAuthState
} from 'baileys'
import { isAllowed } from './access.js'
import { parseCommand } from './command.js'
import { PROFILES } from './config.js'
import { buildSoundSticker, cleanup, makeWorkDir } from './sticker.js'
import { inspectWebp } from './webp.js'
import { clipped, failed, help, noMedia, notVideo, tooBig } from './texts.js'

const MAX_AGE_SECONDS = 10 * 60

const VIDEOISH = (type, node) => {
  if (!node) return false
  if (type === 'videoMessage') return true
  if (type === 'imageMessage') return node.mimetype === 'image/gif' || !!node.gifPlayback
  if (type === 'documentMessage') return /^(video|image)\//.test(node.mimetype || '')
  return false
}

const extFor = (type, node) => {
  const mime = node?.mimetype || ''
  if (mime.includes('gif')) return '.gif'
  if (mime.includes('quicktime')) return '.mov'
  if (mime.includes('webm')) return '.webm'
  if (mime.includes('3gpp')) return '.3gp'
  if (type === 'documentMessage' && node?.fileName?.includes('.')) return path.extname(node.fileName)
  return '.mp4'
}

/** Restores the linked-device session from AUTH_B64, so a host with no disk keeps working. */
export async function restoreAuthFromEnv(authDir, b64, logger) {
  if (!b64) return false
  try {
    await fs.mkdir(authDir, { recursive: true })
    const existing = await fs.readdir(authDir).catch(() => [])
    if (existing.includes('creds.json')) return false
    const payload = JSON.parse(Buffer.from(String(b64).trim(), 'base64').toString('utf8'))
    for (const [name, content] of Object.entries(payload.files || {})) {
      if (!/^[A-Za-z0-9_.-]+$/.test(name)) continue
      await fs.writeFile(path.join(authDir, name), Buffer.from(content, 'base64'))
    }
    logger.info({ files: Object.keys(payload.files || {}).length }, 'restored session from AUTH_B64')
    return true
  } catch (err) {
    logger.error({ err: err.message }, 'could not restore AUTH_B64')
    return false
  }
}

export async function readAuthBundle(authDir) {
  const names = await fs.readdir(authDir)
  const files = {}
  for (const name of names) {
    if (!/^[A-Za-z0-9_.-]+$/.test(name) || name.startsWith('qr') || name.endsWith('.tmp')) continue
    files[name] = (await fs.readFile(path.join(authDir, name))).toString('base64')
  }
  return Buffer.from(JSON.stringify({ files }), 'utf8').toString('base64')
}

export async function startBot({ config, logger, onQR, onPairingCode, onState }) {
  let bundle = config.authB64
  if (!bundle && config.authFile) {
    try {
      bundle = await fs.readFile(config.authFile, 'utf8')
      logger.info({ file: config.authFile }, 'read the session bundle from a file')
    } catch (err) {
      logger.warn({ file: config.authFile, err: err.message }, 'could not read AUTH_FILE')
    }
  }
  await restoreAuthFromEnv(config.authDir, bundle, logger)
  const { state: authState, saveCreds } = await useMultiFileAuthState(config.authDir)

  let sock = null
  let pairingRequested = false
  let reconnects = 0
  const sentIds = new Set()
  const seen = new Map()
  const queue = []
  let running = 0

  const state = {
    connected: false,
    qr: null,
    pairingCode: null,
    lastError: null,
    since: null,
    lastSticker: null
  }
  const publish = () => onState?.({ ...state })

  async function handleMessage(msg) {
    if (!msg?.message || !msg.key?.id) return
    if (sentIds.has(msg.key.id)) return
    const jid = msg.key.remoteJid
    if (!jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return
    const isGroup = jid.endsWith('@g.us')
    if (isGroup && !config.allowGroups) return
    if (seen.has(msg.key.id)) return
    seen.set(msg.key.id, Date.now())
    if (seen.size > 2000) {
      const cutoff = Date.now() - MAX_AGE_SECONDS * 1000
      for (const [id, ts] of seen) if (ts < cutoff) seen.delete(id)
    }
    const age = Math.abs(Date.now() / 1000 - Number(msg.messageTimestamp || 0))
    if (Number.isFinite(age) && age > MAX_AGE_SECONDS) return

    const content = normalizeMessageContent(msg.message)
    if (!content) return
    const type = getContentType(content)
    const node = type ? content[type] : null
    const caption = node?.caption || content.conversation || content.extendedTextMessage?.text || ''
    const cmd = parseCommand(caption, config.commands)
    if (!cmd) return
    if (!isAllowed(msg, config, sock.user?.id)) {
      logger.info({ jid, handles: [msg.key.participant, msg.key.remoteJid] }, 'ignored: sender not allowed')
      return
    }

    const react = async (text) => {
      try {
        await sock.sendMessage(jid, { react: { text, key: msg.key } })
      } catch {
        /* reactions are cosmetic */
      }
    }

    if (cmd.kind === 'help') {
      await sock.sendMessage(jid, { text: help }, { quoted: msg })
      return
    }

    // the media is either the message itself or whatever it replies to
    let target = VIDEOISH(type, node) ? { message: msg, type, node } : null
    if (!target && node?.contextInfo?.quotedMessage) {
      const ctx = node.contextInfo
      const quoted = normalizeMessageContent(ctx.quotedMessage)
      const quotedType = getContentType(quoted)
      const quotedNode = quotedType ? quoted[quotedType] : null
      if (VIDEOISH(quotedType, quotedNode)) {
        target = {
          message: { key: { remoteJid: jid, id: ctx.stanzaId, fromMe: false, participant: ctx.participant }, message: quoted },
          type: quotedType,
          node: quotedNode
        }
      }
    }
    if (!target) {
      await sock.sendMessage(jid, { text: noMedia }, { quoted: msg })
      return
    }

    await react('⏳')
    const work = await makeWorkDir()
    try {
      const buffer = await downloadMediaMessage(target.message, 'buffer', {}, {
        logger,
        reuploadRequest: sock.updateMediaMessage
      })
      const input = path.join(work, `input${extFor(target.type, target.node)}`)
      await fs.writeFile(input, buffer)
      const result = await buildSoundSticker({
        input,
        profile: cmd.profileObj,
        start: cmd.start ?? 0,
        duration: cmd.duration,
        workDir: work,
        speed: config.speed
      })
      let final = result
      let payload = final.ogg ? { sticker: final.webp, sound: final.ogg } : { sticker: final.webp }
      let sent
      try {
        sent = await sock.sendMessage(jid, payload, { quoted: msg })
      } catch (sendErr) {
        // WhatsApp is strict about sticker size: if the big profile is refused, retry small
        if (cmd.profile !== 'normal') {
          logger.warn({ err: sendErr.message }, 'big sticker refused, retrying with the normal profile')
          final = await buildSoundSticker({
            input,
            profile: PROFILES.normal,
            start: cmd.start ?? 0,
            duration: cmd.duration,
            workDir: work,
            speed: config.speed
          })
          payload = final.ogg ? { sticker: final.webp, sound: final.ogg } : { sticker: final.webp }
          sent = await sock.sendMessage(jid, payload, { quoted: msg })
        } else {
          throw sendErr
        }
      }
      if (sent?.key?.id) sentIds.add(sent.key.id)

      // what actually went on the wire, read back from the sent message
      const sticker = sent?.message?.audioStickerMessage?.message?.stickerMessage ||
        sent?.message?.stickerMessage
      const webp = inspectWebp(final.webp)
      logger.info({
        jid,
        isGroup,
        fromMe: !!msg.key.fromMe,
        webpBytes: final.webp.length,
        soundBytes: final.ogg?.length ?? null,
        frames: webp.frames,
        canvas: `${webp.width}x${webp.height}`,
        stickerSeconds: webp.durationSec,
        audioAttachedToSticker: !!sticker?.audioMessage,
        audioMimetype: sticker?.audioMessage?.mimetype ?? null,
        audioSeconds: sticker?.audioMessage?.seconds ?? null,
        isAnimated: sticker?.isAnimated ?? null,
        encoders: final.attempts
      }, 'sticker sent')

      if (config.sendVoiceNote && final.ogg) {
        await sock.sendMessage(jid, { audio: final.ogg, ptt: true, mimetype: 'audio/ogg; codecs=opus' })
      }
      if (final.clipped && cmd.start === undefined && final.source.duration > final.seconds + 3) {
        await sock.sendMessage(
          jid,
          { text: clipped(final.start, Number((final.start + final.seconds).toFixed(0))) },
          { quoted: msg }
        )
      }
      state.lastSticker = {
        at: new Date().toISOString(),
        chat: jid,
        isGroup,
        fromMe: !!msg.key.fromMe,
        webpBytes: final.webp.length,
        soundBytes: final.ogg?.length ?? null,
        frames: webp.frames,
        canvas: `${webp.width}x${webp.height}`,
        stickerSeconds: Number(webp.durationSec.toFixed(2)),
        audioAttachedToSticker: !!sticker?.audioMessage,
        audioSeconds: sticker?.audioMessage?.seconds ?? null,
        audioMimetype: sticker?.audioMessage?.mimetype ?? null,
        profile: cmd.profile,
        encoders: final.attempts
      }
      publish()
      await react('')
    } catch (err) {
      logger.error({ err: err.message, code: err.code }, 'sticker failed')
      const text = err.code === 'NO_VIDEO' ? notVideo : err.code === 'TOO_BIG' ? tooBig : failed
      await react('❌')
      await sock.sendMessage(jid, { text }, { quoted: msg }).catch(() => {})
    } finally {
      await cleanup(work)
    }
  }

  async function requestPairing() {
    if (!sock) throw new Error('not connected yet')
    if (sock.authState.creds.registered) throw new Error('already linked')
    const code = await sock.requestPairingCode(config.phoneNumber)
    state.pairingCode = code
    publish()
    onPairingCode?.(code)
    logger.info({ code }, 'pairing code issued')
    return code
  }

  function pump() {
    while (running < config.maxConcurrent && queue.length) {
      const job = queue.shift()
      running += 1
      job()
        .catch((err) => logger.error({ err: err.message }, 'message job failed'))
        .finally(() => {
          running -= 1
          pump()
        })
    }
  }

  async function connect() {
    sock = makeWASocket({
      auth: authState,
      logger,
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      // keep the socket open while waiting for a pairing code instead of cycling every ~60s
      qrTimeout: 900000,
      browser: Browsers.ubuntu('Chrome'),
      getMessage: async () => undefined
    })
    sock.ev.on('creds.update', saveCreds)

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update
      if (qr) {
        state.qr = qr
        state.connected = false
        publish()
        onQR?.(qr)
        if (config.pairingMode === 'code' && !sock.authState.creds.registered && !pairingRequested) {
          pairingRequested = true
          requestPairing().catch((err) => {
            pairingRequested = false
            logger.warn({ err: err.message }, 'could not request a pairing code')
          })
        }
      }
      if (connection === 'open') {
        state.connected = true
        state.qr = null
        state.pairingCode = null
        state.since = new Date().toISOString()
        state.lastError = null
        reconnects = 0
        publish()
        logger.info({ me: sock.user?.id, name: sock.user?.name }, 'connected to WhatsApp')
      }
      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode
        state.connected = false
        state.lastError = `${lastDisconnect?.error?.message || 'closed'} (${code ?? '?'})`
        publish()
        logger.warn({ code, err: state.lastError }, 'connection closed')
        if (code === DisconnectReason.loggedOut) {
          logger.error('this device was unlinked from WhatsApp; delete the auth folder and scan again')
          return
        }
        reconnects += 1
        const wait = Math.min(30000, 2000 * reconnects)
        setTimeout(() => connect().catch((err) => logger.error({ err: err.message }, 'reconnect failed')), wait)
      }
    })

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify' && type !== 'append') return
      for (const msg of messages || []) {
        queue.push(() => handleMessage(msg))
      }
      pump()
    })

  }

  await connect()
  return { get state() { return state }, get socket() { return sock }, requestPairing }
}
