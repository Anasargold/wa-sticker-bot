const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60, silent: 99 }

const show = (obj) => {
  if (!obj || typeof obj !== 'object') return ''
  const parts = []
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue
    let v = value
    if (key === 'err' && value instanceof Error) v = value.message
    else if (value && typeof value === 'object') {
      try {
        v = JSON.stringify(value)
      } catch {
        v = String(value)
      }
    }
    parts.push(`${key}=${v}`)
  }
  return parts.join(' ')
}

const stamp = () => new Date().toTimeString().slice(0, 8)

export function makeLogger(level = 'info', prefix = '') {
  const min = LEVELS[level] ?? LEVELS.info
  const write = (lvl, a, b) => {
    if (LEVELS[lvl] < min) return
    const msg = typeof a === 'string' ? a : typeof b === 'string' ? b : ''
    const extra = typeof a === 'string' ? (typeof b === 'string' ? '' : show(b)) : show(a)
    const line = [stamp(), lvl.toUpperCase().padEnd(5), prefix, msg, extra].filter(Boolean).join(' ')
    if (lvl === 'error' || lvl === 'fatal') console.error(line)
    else if (lvl === 'warn') console.warn(line)
    else console.log(line)
  }
  const logger = {}
  for (const lvl of ['trace', 'debug', 'info', 'warn', 'error', 'fatal']) {
    logger[lvl] = (a, b) => write(lvl, a, b)
  }
  logger.child = (bindings = {}) => {
    const name = bindings.class || bindings.name || Object.values(bindings)[0] || ''
    return makeLogger(level, name ? `[${name}]` : prefix)
  }
  logger.level = level
  return logger
}
