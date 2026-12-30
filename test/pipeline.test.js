import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAnimatedWebp, proto } from 'baileys'
import { PROFILES } from '../src/config.js'
import { runFfmpeg, probe } from '../src/ffmpeg.js'
import { buildSoundSticker, cleanup, makeWorkDir } from '../src/sticker.js'
import { inspectWebp } from '../src/webp.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const F = (name) => path.join(here, 'fixtures', name)
const PORTRAIT = F('sample-portrait.mp4')   // 540x960, 12s, with audio
const LANDSCAPE = F('sample-landscape.mp4') // 1280x720, 8s, with audio
const GIF = F('sample.gif')                 // 5s, no audio
const SOUND = F('sample-sound.mp3')         // 12s, audio only
const STILL = F('sample-still.jpg')         // 1080x1920 still image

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
  const tagIndex = bytes.indexOf(Buffer.from([0xd2, 0x01])) // field 26, wire type 2
  assert.ok(tagIndex > 0, 'field 26 tag must be in the encoded sticker')
  const back = proto.Message.decode(bytes)
  const audio = back.audioStickerMessage?.message?.stickerMessage?.audioMessage
  assert.ok(audio, 'decoded message must carry sticker audio')
  assert.equal(audio.mimetype, 'audio/ogg; codecs=opus')
  ok('protobuf wire format', { field: 26, tag: '0xd2 0x01', tagByteOffset: tagIndex, encodedBytes: bytes.length })
}

async function check(label, opts, expect) {
  const work = await makeWorkDir()
  const t0 = Date.now()
  try {
    const r = await buildSoundSticker({ workDir: work, ...opts })
    const ms = Date.now() - t0
    const w = inspectWebp(r.webp)
    const a = r.ogg ? await probe(r.oggPath) : null

    assert.ok(r.webp.length <= opts.profile.maxBytes, `${label}: webp ${r.webp.length} > ${opts.profile.maxBytes}`)
    // a still picture encodes as a single-frame sticker; ffmpeg collapses identical frames
    if (!expect.staticOk) assert.ok(isAnimatedWebp(r.webp), `${label}: must be an animated WebP`)
    assert.equal(w.width, 512, `${label}: width ${w.width}`)
    assert.equal(w.height, 512, `${label}: height ${w.height}`)
    if (!expect.staticOk) assert.ok(w.frames >= 1, `${label}: frames ${w.frames}`)
    assert.ok(w.durationSec <= opts.profile.maxSeconds + 0.2, `${label}: ${w.durationSec}s over the profile`)

    if (expect.hasSound) {
      assert.ok(r.ogg && r.ogg.length > 0, `${label}: expected a sound track`)
      assert.equal(r.ogg.toString('latin1', 0, 4), 'OggS')
      assert.ok(r.ogg.subarray(0, 512).includes('OpusHead'), `${label}: must be Ogg Opus`)
      if (isAnimatedWebp(r.webp)) {
        assert.ok(Math.abs((a?.duration ?? 0) - w.durationSec) < 0.6, `${label}: sound ${a?.duration}s vs sticker ${w.durationSec}s`)
      } else {
        assert.ok((a?.duration ?? 0) > 0.5, `${label}: static sticker must still carry a real sound`)
      }
    } else {
      assert.equal(r.ogg, null, `${label}: a source without audio must not invent sound`)
    }
    if (expect.start !== undefined) assert.ok(Math.abs(r.start - expect.start) < 0.35, `${label}: start ${r.start}`)
    if (expect.framesAtLeast !== undefined) assert.ok(w.frames >= expect.framesAtLeast, `${label}: only ${w.frames} frames`)

    ok(label, {
      webpBytes: r.webp.length,
      soundBytes: r.ogg ? r.ogg.length : null,
      canvas: `${w.width}x${w.height}`,
      frames: w.frames,
      stickerSeconds: Number(w.durationSec.toFixed(2)),
      soundSeconds: a ? Number(a.duration.toFixed(2)) : null,
      still: !!r.still,
      encoders: r.attempts,
      ms
    })
    return r
  } finally {
    await cleanup(work)
  }
}

wireCheck()

// square crop: portrait, landscape and a still image must all come out 512x512
await check('portrait 9:16 -> square', { input: PORTRAIT, profile: PROFILES.normal }, { hasSound: true, framesAtLeast: 40 })
await check('landscape 16:9 -> square', { input: LANDSCAPE, profile: PROFILES.normal }, { hasSound: true, framesAtLeast: 40 })
await check('max profile 10s', { input: PORTRAIT, profile: PROFILES.max }, { hasSound: true })
await check('clip 3-9', { input: PORTRAIT, profile: PROFILES.normal, start: 3, duration: 6 }, { hasSound: true, start: 3 })
await check('gif without sound', { input: GIF, profile: PROFILES.normal }, { hasSound: false })

// !ركّب: picture from one file, sound from another
await check('compose: video picture + mp3 sound', { input: LANDSCAPE, audioInput: SOUND, profile: PROFILES.normal }, { hasSound: true, framesAtLeast: 40 })
await check('compose: still image + mp3 sound', { input: STILL, audioInput: SOUND, profile: PROFILES.normal }, { hasSound: true, staticOk: true })
await check('compose: sound from 4s', { input: PORTRAIT, audioInput: SOUND, profile: PROFILES.normal, start: 4, duration: 5 }, { hasSound: true, start: 4 })

// a video with no audio track: sticker still builds, just silent
const work = await makeWorkDir()
const silent = path.join(work, 'silent.mp4')
await runFfmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=480x480:rate=25:duration=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', silent])
await check('video without an audio track', { input: silent, profile: PROFILES.normal }, { hasSound: false })
await cleanup(work)

console.log('\n=== pipeline test ===')
for (const r of results) {
  console.log(`\n✔ ${r.name}`)
  console.log('  ' + JSON.stringify(r.detail))
}
console.log(`\n${results.length} checks passed`)
