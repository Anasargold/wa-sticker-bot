import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import http from 'node:http'
import process from 'node:process'
import QRCode from 'qrcode'
import qrcodeTerminal from 'qrcode-terminal'
import { readAuthBundle, startBot } from './bot.js'
import { config } from './config.js'
import { makeLogger } from './logger.js'

const logger = makeLogger(config.logLevel)
const token = config.qrToken || randomBytes(6).toString('hex')
const latest = { qr: null, qrPng: null, state: { connected: false } }

const page = (title, body) => `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
 body{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#0b141a;color:#e9edef;
      display:flex;min-height:100vh;margin:0;align-items:center;justify-content:center;padding:24px}
 .card{background:#111b21;border:1px solid #223038;border-radius:16px;padding:24px 28px;max-width:520px;width:100%}
 h1{font-size:20px;margin:0 0 8px} p{color:#8696a0;line-height:1.7;margin:8px 0}
 img{width:100%;max-width:360px;background:#fff;border-radius:12px;padding:8px;display:block;margin:16px auto}
 code{background:#1f2c33;padding:2px 6px;border-radius:6px;font-size:13px}
 .ok{color:#00a884}.bad{color:#f15c6d}
</style>
<div class="card"><h1>${title}</h1>${body}</div></html>`

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const given = url.searchParams.get('t') || ''
  const authed = given === token

  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, connected: !!latest.state.connected, since: latest.state.since ?? null, error: latest.state.lastError ?? null }))
    return
  }
  if (url.pathname === '/') {
    const connected = latest.state.connected
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(page('بوت استكرات واتساب', `
      <p>الحالة: <span class="${connected ? 'ok' : 'bad'}">${connected ? 'متصل بواتساب' : 'مش متصل'}</span></p>
      ${latest.state.lastError ? `<p>آخر خطأ: <code>${latest.state.lastError}</code></p>` : ''}
      ${connected ? '<p>البوت شغال. ابعت فيديو مع <code>!صوت</code> على واتساب.</p>'
        : `<p>افتح <a href="/qr?t=${token}" style="color:#00a884">صفحة الـQR</a> وامسح الكود من واتساب: الإعدادات ← الأجهزة المرتبطة ← ربط جهاز.</p>`}
    `))
    return
  }
  if (!authed) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('forbidden')
    return
  }
  if (url.pathname === '/qr.png') {
    if (!latest.qrPng) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('no qr yet')
      return
    }
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
    res.end(latest.qrPng)
    return
  }
  if (url.pathname === '/qr') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(page('اربط واتساب', `
      <p>واتساب على تليفونك ← الإعدادات ← <b>الأجهزة المرتبطة</b> ← <b>ربط جهاز</b> ← امسح الكود.</p>
      <p>الصفحة بتتحدث كل ٣ ثواني لوحدها، والكود بيتبدل كل شوية.</p>
      ${latest.state.pairingCode ? `<p>أو اكتب كود الربط: <code style="font-size:20px">${latest.state.pairingCode}</code></p>` : ''}
      <img src="/qr.png?t=${token}&x=${Date.now()}" alt="QR">
      <script>setTimeout(()=>location.reload(),3000)</script>
    `))
    return
  }
  if (url.pathname === '/pair') {
    try {
      const code = await bot.requestPairing()
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ code, phone: config.phoneNumber, at: new Date().toISOString() }))
    } catch (err) {
      res.writeHead(409, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: err.message }))
    }
    return
  }
  if (url.pathname === '/last') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(latest.state.lastSticker ?? { none: true }))
    return
  }
  if (url.pathname === '/session') {
    try {
      let bundle = ''
      for (let attempt = 0; attempt < 4 && !bundle; attempt++) {
        try {
          bundle = await readAuthBundle(config.authDir)
        } catch (err) {
          if (attempt === 3) throw err
          await new Promise((r) => setTimeout(r, 400))
        }
      }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end(bundle)
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(`could not read the session: ${err.message}`)
    }
    return
  }
  res.writeHead(404, { 'content-type': 'text/plain' })
  res.end('not found')
})

function checkFfmpeg() {
  return new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], (err, stdout) => {
      if (err) resolve(null)
      else resolve(String(stdout).split('\n')[0])
    })
  })
}

const ffmpeg = await checkFfmpeg()
console.log('')
console.log('  🎙️  بوت استكرات واتساب بالصوت')
console.log(`  node ${process.version}`)
console.log(`  ${ffmpeg || '⚠️  ffmpeg مش موجود — البوت مش هيقدر يحوّل حاجة'}`)
console.log(`  الأرقام المسموح لها: ${[...config.ownerNumbers, ...config.allowedNumbers].join(', ') || '(none)'}`)
console.log(`  رقم الربط: +${config.phoneNumber}`)
console.log(`  الوضع: ${config.pairingMode === 'code' ? `كود ربط لـ +${config.phoneNumber}` : 'QR'}`)
const base = process.env.RENDER_EXTERNAL_URL || (config.port ? `http://localhost:${config.port}` : '')
if (base) console.log(`  صفحة الربط: ${base}/qr?t=${token}`)
console.log('')

if (config.port) {
  server.listen(config.port, '0.0.0.0', () => logger.info({ port: config.port }, 'qr page listening'))
}

const bot = await startBot({
  config,
  logger,
  onState: (s) => {
    latest.state = s
  },
  onQR: async (qr) => {
    latest.qr = qr
    qrcodeTerminal.generate(qr, { small: true })
    try {
      latest.qrPng = await QRCode.toBuffer(qr, { width: 512, margin: 1 })
    } catch {
      /* the terminal QR is still there */
    }
    console.log(`\n  ⬆️  امسح الكود من واتساب: الإعدادات ← الأجهزة المرتبطة ← ربط جهاز`)
    if (config.port) console.log(`  أو افتح: http://localhost:${config.port}/qr?t=${token}\n`)
  },
  onPairingCode: (code) => {
    console.log(`\n  🔑 كود الربط: ${code}`)
    console.log(`  واتساب ← الإعدادات ← الأجهزة المرتبطة ← ربط جهاز ← "ربط برقم الهاتف" ← اكتب الكود\n`)
  }
})

if (config.port) {
  setInterval(() => {
    latest.state = bot.state
  }, 1000).unref()
}

process.on('SIGINT', () => {
  logger.info('bye')
  process.exit(0)
})
