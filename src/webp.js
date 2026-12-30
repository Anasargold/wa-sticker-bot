/**
 * Reads an animated WebP the way WhatsApp does: canvas size, frame count and the
 * total playback time from the ANMF chunks. ffprobe cannot demux animated WebP,
 * so the sticker is checked straight from its bytes.
 */
export function inspectWebp(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') {
    throw new Error('not a WebP file')
  }
  let i = 12
  let width = 0
  let height = 0
  let frames = 0
  let durationMs = 0
  let loop = null
  let animated = false
  const chunks = {}
  while (i + 8 <= buf.length) {
    const tag = buf.toString('latin1', i, i + 4)
    const size = buf.readUInt32LE(i + 4)
    const p = i + 8
    chunks[tag] = (chunks[tag] || 0) + 1
    if (tag === 'VP8X' && p + 10 <= buf.length) {
      animated = (buf[p] & 0x02) !== 0
      width = 1 + buf.readUIntLE(p + 4, 3)
      height = 1 + buf.readUIntLE(p + 7, 3)
    } else if (tag === 'VP8 ' && p + 10 <= buf.length) {
      // lossy still frame: 3-byte frame tag, then the 0x9d 0x01 0x2a start code
      if (buf[p + 3] === 0x9d && buf[p + 4] === 0x01 && buf[p + 5] === 0x2a) {
        width = buf.readUInt16LE(p + 6) & 0x3fff
        height = buf.readUInt16LE(p + 8) & 0x3fff
      }
    } else if (tag === 'VP8L' && p + 5 <= buf.length && buf[p] === 0x2f) {
      // lossless still frame: 14 bits of width-1, then 14 bits of height-1
      const bits = buf.readUInt32LE(p + 1)
      width = (bits & 0x3fff) + 1
      height = ((bits >> 14) & 0x3fff) + 1
    } else if (tag === 'ANIM' && p + 6 <= buf.length) {
      loop = buf.readUInt16LE(p + 4)
    } else if (tag === 'ANMF' && p + 15 <= buf.length) {
      frames += 1
      durationMs += buf.readUIntLE(p + 12, 3)
      if (!width) {
        width = 1 + buf.readUIntLE(p + 6, 3)
        height = 1 + buf.readUIntLE(p + 9, 3)
      }
    }
    i = p + size + (size & 1)
  }
  return { width, height, frames, durationMs, durationSec: durationMs / 1000, loop, animated, chunks }
}
