import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateWAMessageContent, proto } from 'baileys'
import { canCarryStickerSound } from 'baileys/lib/Utils/sticker-sound.js'
import { PROFILES } from '../src/config.js'
import { buildSoundSticker, cleanup, makeWorkDir } from '../src/sticker.js'
import { inspectWebp } from '../src/webp.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const VIDEO = path.join(here, 'fixtures/sample-portrait.mp4')
const silentLogger = { trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child: () => silentLogger }

// Stands in for the media upload so the message can be built without a linked account.
const upload = async (filePath, opts) => ({
  mediaUrl: `https://mmg.whatsapp.net/v/t62.15575-24/${opts.mediaType}`,
  directPath: `/v/t62.15575-24/${opts.mediaType}`,
  meta_hmac: 'hmac',
  ts: Math.floor(Date.now() / 1000),
  fbid: 4242
})

const work = await makeWorkDir()
const sticker = await buildSoundSticker({ input: VIDEO, profile: PROFILES.normal, workDir: work })
const webp = inspectWebp(sticker.webp)

const content = await generateWAMessageContent(
  { sticker: sticker.webp, sound: sticker.ogg },
  { upload, logger: silentLogger, jid: '201500351895@s.whatsapp.net' }
)

const inner = content.audioStickerMessage?.message?.stickerMessage
assert.ok(inner, 'Baileys must wrap a sound sticker in audioStickerMessage')
assert.ok(inner.audioMessage, 'the sticker must carry its AudioMessage')
const len = (v) => Number(v?.low ?? v ?? 0)
assert.equal(inner.mimetype, 'image/webp')
assert.equal(inner.isAnimated, true)
assert.equal(len(inner.fileLength), sticker.webp.length)
assert.equal(inner.mediaKey.length, 32)
assert.equal(inner.fileSha256.length, 32)
assert.equal(inner.audioMessage.mimetype, 'audio/ogg; codecs=opus')
assert.equal(len(inner.audioMessage.fileLength), sticker.ogg.length)
assert.equal(inner.audioMessage.seconds, Math.ceil(webp.durationSec))
assert.equal(inner.audioMessage.mediaKey.length, 32)

const bytes = proto.Message.encode(content).finish()
const tag = Buffer.from([0xd2, 0x01]) // field 26 (AudioMessage), wire type 2
assert.ok(bytes.indexOf(tag) > 0, 'field 26 tag must be on the wire')
const decoded = proto.Message.decode(bytes)
assert.ok(decoded.audioStickerMessage.message.stickerMessage.audioMessage.url, 'audio url survives encoding')

// a plain sticker still goes out without the wrapper
const plain = await generateWAMessageContent(
  { sticker: sticker.webp },
  { upload, logger: silentLogger, jid: '201500351895@s.whatsapp.net' }
)
assert.ok(plain.stickerMessage, 'a silent sticker stays a plain stickerMessage')
assert.ok(!plain.audioStickerMessage, 'no wrapper without sound')

assert.equal(canCarryStickerSound('status@broadcast'), false)
assert.equal(canCarryStickerSound('201500351895@s.whatsapp.net'), true)

await cleanup(work)

console.log('\n=== send path (Baileys content builder, real media) ===')
console.log(JSON.stringify({
  sticker: {
    mimetype: inner.mimetype,
    isAnimated: inner.isAnimated,
    canvas: `${webp.width}x${webp.height} (from the WebP bytes)`,
    fileLength: Number(inner.fileLength?.low ?? inner.fileLength),
    frames: webp.frames,
    seconds: Number(webp.durationSec.toFixed(2)),
    directPath: inner.directPath
  },
  sound: {
    mimetype: inner.audioMessage.mimetype,
    fileLength: Number(inner.audioMessage.fileLength?.low ?? inner.audioMessage.fileLength),
    seconds: inner.audioMessage.seconds,
    directPath: inner.audioMessage.directPath
  },
  wrapper: 'audioStickerMessage.message.stickerMessage',
  encodedBytes: bytes.length,
  field26TagAt: bytes.indexOf(tag)
}, null, 2))
console.log('\nsend-path checks passed')
