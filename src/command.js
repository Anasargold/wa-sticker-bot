import { PROFILES } from './config.js'

const TIME = /^(?:(\d{1,2}):)?(\d{1,3})(?:\.(\d{1,2}))?$/

/** strips Arabic diacritics and unifies alef/ya/ta-marbuta so !ركّب and !ركب match */
export const normalizeWord = (word) =>
  String(word || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()

/** "3" -> 3s, "0:12" -> 12s, "1:05.5" -> 65.5s */
export function parseTime(token) {
  const m = TIME.exec(token)
  if (!m) return null
  const [, mm, ss, frac] = m
  const seconds = (mm ? Number(mm) * 60 : 0) + Number(ss) + (frac ? Number(`0.${frac}`) : 0)
  return Number.isFinite(seconds) ? seconds : null
}

/**
 * Parses a caption like "!صوت", "!صوت max", "!صوت 3-9", "!صوت 0:12".
 * Returns null when the caption is not a command.
 */
export function parseCommand(text, commands, composeCommands = []) {
  if (!text) return null
  const trimmed = text.trim()
  if (!trimmed) return null

  const prefixed = /^[!/.#]\s*(\S+)\s*([\s\S]*)$/.exec(trimmed)
  let word = ''
  let rest = ''
  if (prefixed) {
    word = prefixed[1]
    rest = prefixed[2] || ''
  } else {
    // bare word only counts when the whole caption is the command
    const bare = /^(\S+)$/.exec(trimmed)
    if (!bare) return null
    word = bare[1]
  }

  const normalized = normalizeWord(word)
  const isHelp = ['help', 'مساعده', 'شرح'].includes(normalized)
  const isCommand = commands.some((c) => normalizeWord(c) === normalized)
  const isCompose = composeCommands.some((c) => normalizeWord(c) === normalized)
  if (!isCommand && !isHelp && !isCompose) return null
  if (isHelp) return { kind: 'help' }

  const tokens = rest.split(/[\s,]+/).filter(Boolean)
  const opts = { profile: 'normal', start: undefined, duration: undefined, errors: [] }

  for (const token of tokens) {
    const lower = token.toLowerCase()
    if (lower === 'max' || lower === 'ماكس' || lower === 'كبير') {
      opts.profile = 'max'
      continue
    }
    const range = /^(.+?)-(.+)$/.exec(token)
    if (range) {
      const a = parseTime(range[1])
      const b = parseTime(range[2])
      if (a !== null && b !== null && b > a) {
        opts.start = a
        opts.duration = b - a
      } else {
        opts.errors.push(token)
      }
      continue
    }
    const single = parseTime(token)
    if (single !== null) {
      opts.start = single
      continue
    }
    opts.errors.push(token)
  }

  const profile = PROFILES[opts.profile] || PROFILES.normal
  if (opts.duration !== undefined && opts.duration > profile.maxSeconds) {
    opts.duration = profile.maxSeconds
    opts.truncatedByProfile = true
  }
  return { kind: isCompose ? 'compose' : 'sticker', ...opts, profileObj: profile }
}
