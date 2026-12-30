import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export async function probe(file) {
  const { stdout } = await exec(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { maxBuffer: 16 * 1024 * 1024 }
  )
  const info = JSON.parse(stdout)
  const streams = info.streams || []
  const video = streams.find((s) => s.codec_type === 'video')
  const audio = streams.find((s) => s.codec_type === 'audio')
  const duration = Number(info.format?.duration ?? video?.duration ?? 0) || 0
  const fps = video ? Number(String(video.avg_frame_rate || '0').split('/')[0]) /
    Number(String(video.avg_frame_rate || '1').split('/')[1] || 1) : 0
  const frames = Number(video?.nb_frames ?? 0) || 0
  return {
    duration,
    hasVideo: !!video,
    hasAudio: !!audio,
    width: video?.width,
    height: video?.height,
    fps: Number.isFinite(fps) ? fps : 0,
    frames,
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    // a still image decodes as one frame with no duration
    still: !!video && !audio && duration < 0.2 && (!frames || frames <= 1)
  }
}

export async function runFfmpeg(args) {
  return exec('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    maxBuffer: 32 * 1024 * 1024
  })
}

/**
 * Animated WebP, always a 512x512 square.
 * Cover crop: scale until the frame covers 512x512, then cut the middle out of it.
 * Portrait sources keep a little more of the top (faces sit above the middle).
 */
export async function encodeAnimatedWebp({ input, out, start, duration, fps, quality, compressionLevel = 4, still = false }) {
  const filter = [
    `fps=${fps}`,
    'scale=512:512:force_original_aspect_ratio=increase',
    'crop=512:512:(iw-512)/2:(ih-512)*0.38',
    'setsar=1',
    'format=rgba'
  ].join(',')
  const loopArgs = still ? ['-loop', '1'] : []
  await runFfmpeg([
    '-ss', String(start),
    '-t', String(duration),
    ...loopArgs,
    '-i', input,
    '-an',
    '-vf', filter,
    '-c:v', 'libwebp_anim',
    '-lossless', '0',
    '-q:v', String(quality),
    '-compression_level', String(compressionLevel),
    '-loop', '0',
    '-fps_mode', 'passthrough',
    '-f', 'webp',
    out
  ])
}

/** Ogg Opus mono, same window as the sticker: the format WhatsApp plays sticker sound from. */
export async function encodeOggOpus({ input, out, start, duration }) {
  await runFfmpeg([
    '-ss', String(start),
    '-t', String(duration),
    '-i', input,
    '-vn',
    '-ac', '1',
    '-ar', '48000',
    '-c:a', 'libopus',
    '-b:a', '32k',
    '-vbr', 'on',
    '-application', 'audio',
    '-f', 'ogg',
    out
  ])
}
