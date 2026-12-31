import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readAuthBundle, restoreAuthFromEnv } from '../src/bot.js'

const silent = { trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child: () => silent }

const src = await fs.mkdtemp(path.join(os.tmpdir(), 'auth-src-'))
const dst = await fs.mkdtemp(path.join(os.tmpdir(), 'auth-dst-'))
await fs.writeFile(path.join(src, 'creds.json'), JSON.stringify({ me: { id: '201234@s.whatsapp.net' }, noiseKey: 'x' }))
await fs.writeFile(path.join(src, 'app-state-sync-key-AAAA.json'), '{"key":"a"}')
await fs.writeFile(path.join(src, 'session-1.json'), '{"s":1}')
await fs.writeFile(path.join(src, 'pre-key-1.json'), '{"p":1}')
await fs.writeFile(path.join(src, 'lid-mapping-1234.json'), '"201234"')
await fs.writeFile(path.join(src, 'lid-mapping-1234_reverse.json'), '"201234"')
await fs.writeFile(path.join(src, 'creds.json.tmp'), 'half written')

const compact = await readAuthBundle(src, { compact: true })
const parsed = JSON.parse(Buffer.from(compact, 'base64').toString('utf8'))
const names = Object.keys(parsed.files).sort()
assert.deepEqual(names, ['app-state-sync-key-AAAA.json', 'creds.json', 'pre-key-1.json', 'session-1.json'])
assert.ok(!names.some((n) => n.startsWith('lid-mapping')), 'LID mappings must be left out of the saved bundle')
assert.ok(!names.some((n) => n.endsWith('.tmp')), 'half written files must be left out')

const full = await readAuthBundle(src)
const fullNames = Object.keys(JSON.parse(Buffer.from(full, 'base64').toString('utf8')).files)
assert.ok(fullNames.some((n) => n.startsWith('lid-mapping')), 'the manual export keeps everything')

const restored = await restoreAuthFromEnv(dst, compact, silent)
assert.equal(restored, true)
const after = (await fs.readdir(dst)).sort()
assert.deepEqual(after, ['app-state-sync-key-AAAA.json', 'creds.json', 'pre-key-1.json', 'session-1.json'])
const creds = JSON.parse(await fs.readFile(path.join(dst, 'creds.json'), 'utf8'))
assert.equal(creds.me.id, '201234@s.whatsapp.net')

// an existing session is never overwritten by the stored copy
const second = await restoreAuthFromEnv(dst, compact, silent)
assert.equal(second, false, 'an already linked folder must be kept')

await fs.rm(src, { recursive: true, force: true })
await fs.rm(dst, { recursive: true, force: true })

console.log('\n=== session store round-trip ===')
console.log(JSON.stringify({ savedFiles: names, savedBytes: compact.length, fullBytes: full.length, restored: true }, null, 2))
console.log('\nsession checks passed')
