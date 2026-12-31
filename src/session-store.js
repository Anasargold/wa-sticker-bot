import Redis from 'ioredis'

const KEY = 'wa-sticker-bot:session'

/**
 * Keeps the linked-device session in a Redis-compatible store (Render Key Value),
 * so a restart on a host with no disk comes back linked instead of asking for a code.
 */
export function makeSessionStore(url, logger) {
  if (!url) return null
  let redis
  try {
    redis = new Redis(url, {
      maxRetriesPerRequest: 2,
      connectTimeout: 8000,
      retryStrategy: (times) => Math.min(times * 500, 5000)
    })
  } catch (err) {
    logger.warn({ err: err.message }, 'could not set up the session store')
    return null
  }
  redis.on('error', (err) => logger.warn({ err: err.message }, 'session store error'))
  redis.on('ready', () => logger.info('session store ready'))
  return {
    async load() {
      const value = await redis.get(KEY)
      return value || null
    },
    async save(bundle) {
      await redis.set(KEY, bundle)
    },
    async clear() {
      await redis.del(KEY)
    },
    close() {
      redis.disconnect()
    }
  }
}
