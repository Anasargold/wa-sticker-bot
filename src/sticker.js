import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { encodeAnimatedWebp, encodeOggOpus, probe } from './ffmpeg.js'

/** quality ladder: smooth+sharp first, then smaller and smaller */
const LADDERS = {
  normal: [
    { fps: 15, quality: 55, compressionLevel: 4 },
    { fps: 13, quality: 45, compressionLevel: 4 },
    { fps: 11, quality: 35, compressionLevel: 4 },
    { fps: 9, quality: 25, compressionLevel: 3 },
    { fps: 8, quality: 18, compressionLevel: 3 }
  ],
  fast: [
    { fps: 12, quality: 50, compressionLevel: 2 },
    { fps: 10, quality: 40, compressionLevel: 2 },
    { fps: 8, quality: 30, compressionLevel: 2 },
    { fps: 6, quality: 22, compressionLevel: 2 }
  ]
}

const MAX_ATTEMPTS = 12

export async function makeWorkDir() {
  const dir = path.join(os.tmpdir(), `wa-sticker-${randomBytes(4).toString('hex')}`)
  await fs.mkdir(dir, { recursive: true })
  return dir
}

export async function cleanup(dir) {
  try {
    await fs.rm(dir, { recursive: true, force: true })
  } catch {
    /* nothing to do */
  }
}

/**
 * Builds the animated WebP + the Ogg Opus sound for one sticker.
 * `input` is the picture, `audioInput` (optional) is a second file to take the sound from.
 * Shrinks quality/fps, then the clip length, until the WebP fits the profile.
 */
export async function buildSoundSticker({ input, audioInput, profile, start = 0, duration, workDir, speed = 'normal' }) {
  const LADDER = LADDERS[speed] || LADDERS.normal
  const visual = await probe(input)
  if (!visual.hasVideo) {
    const err = new Error('no-video')
    err.code = 'NO_VIDEO'
    throw err
  }
  const sound = audioInput ? await probe(audioInput) : visual
  const hasSound = !!sound.hasAudio

  const visualDuration = visual.still ? 0 : visual.duration || 0
  const soundDuration = hasSound ? sound.duration || 0 : 0
  const wanted = duration ?? profile.maxSeconds
  let clipLength = Math.min(wanted, profile.maxSeconds)
  if (visualDuration > 0) clipLength = Math.min(clipLength, visualDuration - Math.min(start, Math.max(0, visualDuration - 0.5)))
  if (soundDuration > 0) clipLength = Math.min(clipLength, Math.max(0.5, soundDuration - start))
  if (!(clipLength > 0.5)) clipLength = Math.min(profile.maxSeconds, 3)

  const webpPath = path.join(workDir, 'sticker.webp')
  const oggPath = path.join(workDir, 'sound.ogg')
  const attempts = []

  let webp = null
  let used = null
  let length = clipLength
  const startedAt = Date.now()
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const rung = LADDER[Math.min(i, LADDER.length - 1)]
    if (i >= LADDER.length) length = Math.max(1.5, length - 0.5)
    await encodeAnimatedWebp({
      input,
      out: webpPath,
      start: visual.still ? 0 : start,
      duration: length,
      fps: rung.fps,
      quality: rung.quality,
      compressionLevel: rung.compressionLevel,
      still: visual.still
    })
    webp = await fs.readFile(webpPath)
    attempts.push({ fps: rung.fps, quality: rung.quality, seconds: Number(length.toFixed(2)), bytes: webp.length, ms: Date.now() - startedAt })
    if (webp.length <= profile.maxBytes) {
      used = rung
      break
    }
  }
  if (!used) {
    const err = new Error('too-big')
    err.code = 'TOO_BIG'
    err.attempts = attempts
    throw err
  }

  let ogg = null
  if (hasSound) {
    await encodeOggOpus({ input: audioInput || input, out: oggPath, start, duration: length })
    ogg = await fs.readFile(oggPath)
  }

  return {
    webp,
    ogg,
    webpPath,
    oggPath,
    attempts,
    used,
    seconds: Number(length.toFixed(2)),
    start: Number(start.toFixed(2)),
    source: visual,
    soundSource: sound,
    still: visual.still,
    clipped: (visualDuration || soundDuration) > start + length + 0.2
  }
}
