/**
 * Extract clean letter handshape IMAGES from the letter video clips.
 *
 * For each letter a–z: dump frames from web/public/signs/letters/{L}.mp4,
 * run MediaPipe (headless Chromium, same CPU path as the app) and pick the
 * frame where the hand is most confidently detected, then crop a square
 * around the hand and save as web/public/signs/letters/{L}.png.
 *
 * Usage: tsx extract-letter-images.ts
 */
import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, extname, normalize as normPath } from 'node:path'
import puppeteer from 'puppeteer-core'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz'
const FPS = 4
const MAX_W = 640
const MIN_SCORE = 0.5
const PAD = 0.5 // bbox side padding multiplier (1.5x total)

const ROOT = join(import.meta.dirname, '..', '..')
const WEB_PUBLIC = join(ROOT, 'web', 'public')
const LETTERS_DIR = join(WEB_PUBLIC, 'signs', 'letters')
const VENDOR_BUNDLE = join(ROOT, 'web', 'node_modules', '@mediapipe', 'tasks-vision', 'vision_bundle.mjs')
const RT = '/tmp/signlang_rt' // staged wasm + model
const PORT = 8876

const CHROME =
  ['/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/snap/bin/chromium', '/usr/bin/chrome'].find((p) => existsSync(p))

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.png': 'image/png',
}

function serve(framesDir: string): Server {
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0])
    try {
      let file: string
      if (url === '/harness.html') file = join(import.meta.dirname, '..', 'harness.html')
      else if (url === '/vendor/vision_bundle.mjs') file = VENDOR_BUNDLE
      else if (url.startsWith('/wasm/')) file = join(RT, 'wasm', url.slice('/wasm/'.length))
      else if (url.startsWith('/models/')) file = join(RT, 'models', url.slice('/models/'.length))
      else if (url.startsWith('/frames/')) file = join(framesDir, url.slice('/frames/'.length))
      else { res.writeHead(404); res.end('not found'); return }

      const safe = normPath(file)
      const ALLOWED = [normPath(join(ROOT, 'tools')), normPath(WEB_PUBLIC), normPath(join(ROOT, 'web')), normPath(RT), normPath(framesDir)]
      if (!ALLOWED.some((base) => safe.startsWith(base))) { res.writeHead(403); res.end('forbidden'); return }
      if (!existsSync(safe) || !statSync(safe).isFile()) { res.writeHead(404); res.end('missing'); return }
      res.writeHead(200, { 'content-type': MIME[extname(safe)] ?? 'application/octet-stream' })
      res.end(readFileSync(safe))
    } catch { res.writeHead(500); res.end('error') }
  })
  server.listen(PORT, '127.0.0.1')
  return server
}

async function main(): Promise<void> {
  if (!CHROME) throw new Error('No Chromium found')
  if (!existsSync(join(RT, 'models', 'hand_landmarker.task'))) {
    throw new Error('Model missing — stage it first: mkdir -p /tmp/signlang_rt/models && curl -L -o /tmp/signlang_rt/models/hand_landmarker.task https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task')
  }

  const framesDir = join(tmpdir(), `signlang-img-${Date.now()}`)
  mkdirSync(framesDir, { recursive: true })
  const server = serve(framesDir)
  await new Promise<void>((r) => server.once('listening', r))

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    protocolTimeout: 900000,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio'],
  })

  const results: Record<string, string> = {}
  try {
    const page = await browser.newPage()
    page.on('pageerror', (err) => console.error('[page]', err.message))
    await page.goto(`http://127.0.0.1:${PORT}/harness.html`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => typeof window.__bestFrame === 'function', { timeout: 30000 })

    for (const L of ALPHABET) {
      const clip = join(LETTERS_DIR, `${L}.mp4`)
      if (!existsSync(clip)) { console.log(`${L}: no clip — skipped`); continue }
      const sub = join(framesDir, L)
      mkdirSync(sub, { recursive: true })
      const res = spawnSync(
        'ffmpeg',
        ['-y', '-i', clip, '-vf', `fps=${FPS},scale=${MAX_W}:-1`, join(sub, 'f_%04d.png')],
        { stdio: ['ignore', 'ignore', 'pipe'] },
      )
      if (res.status !== 0) { console.log(`${L}: ffmpeg failed`); continue }
      const files = readdirSync(sub).filter((f) => f.endsWith('.png')).sort()
      if (files.length === 0) { console.log(`${L}: no frames`); continue }
      console.log(`[${L}] ${files.length} frames`)

      const items = files.map((f) => ({ file: `${L}/${f}` }))
      const best = (await page.evaluate(
        (its, minScore) => (window as unknown as {
          __bestFrame: (i: unknown[], s: number) => Promise<{ file: string; score: number; bbox: { x: number; y: number; w: number; h: number } } | null>
        }).__bestFrame(its, minScore),
        items as unknown[],
        MIN_SCORE,
      )) as { file: string; score: number; bbox: { x: number; y: number; w: number; h: number } } | null

      if (!best) {
        // Fallback: middle frame, whole-image crop
        const mid = files[Math.floor(files.length / 2)]
        const src = join(sub, mid)
        const out = join(LETTERS_DIR, `${L}.png`)
        spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512', '-frames:v', '1', out])
        results[L] = `signs/letters/${L}.png`
        console.log(`[${L}] no hand found — used middle frame`)
        continue
      }

      // Square crop around the hand bbox (normalized coords), padded.
      const cx = best.bbox.x + best.bbox.w / 2
      const cy = best.bbox.y + best.bbox.h / 2
      let side = Math.max(best.bbox.w, best.bbox.h) * (1 + PAD * 2)
      side = Math.min(1, Math.max(0.18, side))
      let x = Math.max(0, cx - side / 2)
      let y = Math.max(0, cy - side / 2)
      x = Math.min(1 - side, x)
      y = Math.min(1 - side, y)
      // Frame pixel size
      const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', join(sub, files[0])], { encoding: 'utf8' })
      const [W, H] = probe.stdout.trim().split('x').map(Number)
      const px = Math.round(x * W), py = Math.round(y * H)
      const ps = Math.round(side * W)
      const src = join(sub, best.file.split('/')[1])
      const out = join(LETTERS_DIR, `${L}.png`)
      const crop = spawnSync(
        'ffmpeg',
        ['-y', '-v', 'error', '-i', src, '-vf', `crop=${ps}:${ps}:${px}:${py},scale=512:512`, '-frames:v', '1', out],
        { encoding: 'utf8' },
      )
      if (crop.status !== 0 || !existsSync(out) || statSync(out).size < 4000) {
        console.log(`[${L}] crop failed — falling back to full frame`)
        spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512', '-frames:v', '1', out])
      }
      results[L] = `signs/letters/${L}.png`
      const kb = Math.round(statSync(out).size / 1024)
      console.log(`[${L}] ok (score=${best.score.toFixed(2)}, crop=${ps}px) -> ${kb}KB`)
    }

    console.log('DONE — ' + Object.keys(results).length + '/26 letter images')
  } finally {
    await browser.close()
    server.close()
    rmSync(framesDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('[img] FAILED:', err)
  process.exit(1)
})
