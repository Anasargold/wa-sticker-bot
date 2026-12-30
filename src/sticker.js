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
 * Shrinks quality/fps, then the clip length, until the WebP fits the profile.
 */
export async function buildSoundSticker({ input, profile, start = 0, duration, workDir, speed = 'normal' }) {
  const LADDER = LADDERS[speed] || LADDERS.normal
  const info = await probe(input)
  if (!info.hasVideo) {
    const err = new Error('no-video')
    err.code = 'NO_VIDEO'
    throw err
  }
  const mediaDuration = info.duration || 0
  let clipStart = Math.max(0, Math.min(start, Math.max(0, mediaDuration - 0.5)))
  const available = mediaDuration ? mediaDuration - clipStart : profile.maxSeconds
  let clipLength = Math.min(duration ?? profile.maxSeconds, profile.maxSeconds, available)
  if (!(clipLength > 0.5)) clipLength = Math.min(profile.maxSeconds, Math.max(0.5, available))

  const webpPath = path.join(workDir, 'sticker.webp')
  const oggPath = path.join(workDir, 'sound.ogg')
  const attempts = []

  let webp = null
  let used = null
  const startedAt = Date.now()
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const rung = LADDER[Math.min(i, LADDER.length - 1)]
    // once the ladder is exhausted, keep the last rung and shorten the clip
    if (i >= LADDER.length) clipLength = Math.max(1.5, clipLength - 0.5)
    await encodeAnimatedWebp({
      input,
      out: webpPath,
      start: clipStart,
      duration: clipLength,
      fps: rung.fps,
      quality: rung.quality,
      compressionLevel: rung.compressionLevel
    })
    webp = await fs.readFile(webpPath)
    attempts.push({ fps: rung.fps, quality: rung.quality, seconds: Number(clipLength.toFixed(2)), bytes: webp.length, ms: Date.now() - startedAt })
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
  if (info.hasAudio) {
    await encodeOggOpus({ input, out: oggPath, start: clipStart, duration: clipLength })
    ogg = await fs.readFile(oggPath)
  }

  return {
    webp,
    ogg,
    webpPath,
    oggPath,
    attempts,
    used,
    seconds: Number(clipLength.toFixed(2)),
    start: Number(clipStart.toFixed(2)),
    source: info,
    clipped: mediaDuration > clipStart + clipLength + 0.2
  }
}
