import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAnimatedWebp, proto } from 'baileys'
import { PROFILES } from '../src/config.js'
import { runFfmpeg, probe } from '../src/ffmpeg.js'
import { buildSoundSticker, cleanup, makeWorkDir } from '../src/sticker.js'
import { inspectWebp } from '../src/webp.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const VIDEO = path.join(here, 'fixtures/sample-portrait.mp4')
const GIF = path.join(here, 'fixtures/sample.gif')

const results = []
const ok = (name, detail) => results.push({ ok: true, name, detail })

/** The wire format proof: field 26 of StickerMessage carries the AudioMessage. */
function wireCheck() {
  const sticker = {
    url: 'https://mmg.whatsapp.net/v/t62.15575-24/sticker',
    fileSha256: Buffer.alloc(32, 2),
    fileEncSha256: Buffer.alloc(32, 3),
    mediaKey: Buffer.alloc(32, 1),
    mimetype: 'image/webp',
    height: 512,
    width: 512,
    directPath: '/v/t62.15575-24/sticker',
    fileLength: 450398,
    isAnimated: true,
    audioMessage: {
      url: 'https://mmg.whatsapp.net/v/t62.15575-24/sound',
      fileSha256: Buffer.alloc(32, 5),
      fileEncSha256: Buffer.alloc(32, 6),
      mediaKey: Buffer.alloc(32, 4),
      mimetype: 'audio/ogg; codecs=opus',
      fileLength: 32195,
      directPath: '/v/t62.15575-24/sound',
      seconds: 6
    }
  }
  const bytes = proto.Message.encode({ audioStickerMessage: { message: { stickerMessage: sticker } } }).finish()
  // field 26, wire type 2 => (26 << 3) | 2 = 210 => varint 0xd2 0x01
  const tagIndex = bytes.indexOf(Buffer.from([0xd2, 0x01]))
  assert.ok(tagIndex > 0, 'field 26 tag must be in the encoded sticker')
  const back = proto.Message.decode(bytes)
  const audio = back.audioStickerMessage?.message?.stickerMessage?.audioMessage
  assert.ok(audio, 'decoded message must carry sticker audio')
  assert.equal(audio.mimetype, 'audio/ogg; codecs=opus')
  assert.equal(audio.seconds, 6)
  assert.equal(back.audioStickerMessage.message.stickerMessage.isAnimated, true)
  ok('protobuf wire format', {
    field: 26,
    tag: '0xd2 0x01',
    tagByteOffset: tagIndex,
    encodedBytes: bytes.length,
    roundTripAudio: audio.mimetype
  })
}

async function checkSticker(label, input, profile, opts, expect) {
  const work = await makeWorkDir()
  const t0 = Date.now()
  try {
    const r = await buildSoundSticker({ input, profile, workDir: work, ...opts })
    const ms = Date.now() - t0
    const w = inspectWebp(r.webp)
    const a = r.ogg ? await probe(r.oggPath) : null

    assert.ok(r.webp.length <= profile.maxBytes, `${label}: webp ${r.webp.length} > ${profile.maxBytes}`)
    assert.ok(isAnimatedWebp(r.webp), `${label}: must be an animated WebP`)
    assert.equal(w.width, 512, `${label}: width ${w.width}`)
    assert.equal(w.height, 512, `${label}: height ${w.height}`)
    assert.equal(w.animated, true)
    assert.ok(w.frames >= 2, `${label}: frames ${w.frames}`)
    assert.ok(w.durationSec <= profile.maxSeconds + 0.15, `${label}: ${w.durationSec}s > ${profile.maxSeconds}s`)

    if (expect.hasSound) {
      assert.ok(r.ogg && r.ogg.length > 0, `${label}: expected a sound track`)
      assert.equal(r.ogg.toString('latin1', 0, 4), 'OggS')
      assert.ok(r.ogg.subarray(0, 512).includes('OpusHead'), `${label}: must be Ogg Opus`)
      assert.ok(r.ogg.length < 1000 * 1024, `${label}: sound must stay under 1MB`)
      assert.ok(
        Math.abs((a?.duration ?? 0) - w.durationSec) < 0.6,
        `${label}: sound ${a?.duration}s must match sticker ${w.durationSec}s`
      )
    } else {
      assert.equal(r.ogg, null, `${label}: a source without audio must not invent sound`)
    }
    if (expect.start !== undefined) assert.ok(Math.abs(r.start - expect.start) < 0.35, `${label}: start ${r.start}`)

    ok(label, {
      webpBytes: r.webp.length,
      webpLimit: profile.maxBytes,
      soundBytes: r.ogg ? r.ogg.length : null,
      canvas: `${w.width}x${w.height}`,
      frames: w.frames,
      loop: w.loop,
      stickerSeconds: w.durationSec,
      soundSeconds: a ? Number(a.duration.toFixed(2)) : null,
      soundCodec: a?.audioCodec ?? null,
      encoders: r.attempts,
      ms
    })
    return r
  } finally {
    await cleanup(work)
  }
}

wireCheck()

await checkSticker('video 6s normal', VIDEO, PROFILES.normal, {}, { hasSound: true, start: 0 })
await checkSticker('video 10s max', VIDEO, PROFILES.max, {}, { hasSound: true, start: 0 })
await checkSticker('video clip 3-9', VIDEO, PROFILES.normal, { start: 3, duration: 6 }, { hasSound: true, start: 3 })
await checkSticker('gif without sound', GIF, PROFILES.normal, {}, { hasSound: false })

// a video with no audio track: sticker still builds, just silent
const work = await makeWorkDir()
const silent = path.join(work, 'silent.mp4')
await runFfmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=480x480:rate=25:duration=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', silent])
await checkSticker('video without audio track', silent, PROFILES.normal, {}, { hasSound: false })
await cleanup(work)

console.log('\n=== pipeline test ===')
for (const r of results) {
  console.log(`\n✔ ${r.name}`)
  console.log('  ' + JSON.stringify(r.detail))
}
console.log(`\n${results.length} checks passed`)
