/**
 * Batch landmark extractor for SignLang — headless-Chromium edition.
 *
 * Node's MediaPipe path runs on software GL (~15s/frame, unusable), so this
 * drives a real headless Chromium page (tools/harness.html) that runs the
 * exact same HandLandmarker + GPU delegate the web app uses — fast, and the
 * training data matches production inference conditions.
 *
 * Modes:
 *   Single label  : tsx extract.ts --video clip.mp4 --label A [--out data/samples-A.json]
 *   Alphabet split: tsx extract.ts --video alphabet.mp4 --alphabet [--out data/samples-*.json]
 *                   (labels each frame A..Z by time-segment — the video must show
 *                    the letters in order, roughly evenly paced; J/Z excluded
 *                    because they are motion signs a single-frame KNN can't learn)
 *
 * Output per label: { "label": "A", "samples": [ [63 floats], ... ] }
 */

import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, extname, normalize as normPath } from 'node:path'
import puppeteer from 'puppeteer-core'

/* ------------------------------------------------------------------ */
/* CLI                                                                */
/* ------------------------------------------------------------------ */

const args = process.argv.slice(2)
const get = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const video = get('--video')
const label = get('--label')
const out = get('--out')
const fpsArg = get('--fps')
const alphabet = args.includes('--alphabet')

if (!video || !existsSync(video)) {
  console.error('Usage: tsx extract.ts --video <file> (--label <L> | --alphabet) [--out <file>]')
  process.exit(1)
}
if (!label && !alphabet) {
  console.error('Provide --label <L> for a single-sign clip, or --alphabet for A..Z segmentation.')
  process.exit(1)
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const FPS = fpsArg ? parseInt(fpsArg, 10) : 3 // frames per second sampled from the video
const MAX_W = 320                // downscale for speed
const MIN_SCORE = 0.6            // min handedness score to keep a frame
const MAX_PER_LABEL = 500        // hard cap per letter
const MIN_GAP_S = 0.4            // min seconds between kept frames for the same letter

const ROOT = join(import.meta.dirname, '..', '..')
const WEB_PUBLIC = join(ROOT, 'web', 'public')
const VENDOR_BUNDLE = join(ROOT, 'web', 'node_modules', '@mediapipe', 'tasks-vision', 'vision_bundle.mjs')
const DATA_DIR = join(ROOT, 'tools', 'data')
const PORT = 8877

const CHROME =
  ['/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/snap/bin/chromium', '/usr/bin/chrome'].find((p) => existsSync(p))

/* ------------------------------------------------------------------ */
/* Static server                                                      */
/* ------------------------------------------------------------------ */

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.png': 'image/png',
  '.json': 'application/json',
}

function serve(framesDir: string): Server {
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0])
    try {
      let file: string
      if (url === '/harness.html') file = join(import.meta.dirname, '..', 'harness.html')
      else if (url === '/vendor/vision_bundle.mjs') file = VENDOR_BUNDLE
      else if (url.startsWith('/wasm/')) file = join(WEB_PUBLIC, 'wasm', url.slice('/wasm/'.length))
      else if (url.startsWith('/models/')) file = join(WEB_PUBLIC, 'models', url.slice('/models/'.length))
      else if (url.startsWith('/frames/')) file = join(framesDir, url.slice('/frames/'.length))
      else { res.writeHead(404); res.end('not found'); return }

      const safe = normPath(file)
      const ALLOWED = [normPath(join(ROOT, 'tools')), normPath(WEB_PUBLIC), normPath(join(ROOT, 'web')), normPath(framesDir)]
      if (!ALLOWED.some((base) => safe.startsWith(base))) {
        console.error('[server] 403:', url, '->', safe)
        res.writeHead(403); res.end('forbidden'); return
      }
      if (!existsSync(safe) || !statSync(safe).isFile()) {
        console.error('[server] 404:', url, '->', safe)
      }
      if (url === '/favicon.ico') { res.writeHead(204); res.end(); return }
      if (!existsSync(safe) || !statSync(safe).isFile()) { res.writeHead(404); res.end('missing'); return }
      res.writeHead(200, { 'content-type': MIME[extname(safe)] ?? 'application/octet-stream' })
      res.end(readFileSync(safe))
    } catch {
      res.writeHead(500)
      res.end('error')
    }
  })
  server.listen(PORT, '127.0.0.1')
  return server
}

/* ------------------------------------------------------------------ */
/* Frame dump + labeling                                              */
/* ------------------------------------------------------------------ */

interface Item { file: string; label: string }

function dumpAndLabel(videoPath: string, dir: string): Item[] {
  mkdirSync(dir, { recursive: true })
  const res = spawnSync(
    'ffmpeg',
    ['-y', '-i', videoPath, '-vf', `fps=${FPS},scale=${MAX_W}:-1`, join(dir, 'frame_%04d.png')],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${res.stderr?.toString().slice(0, 500)}`)

  const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort()
  const total = files.length

  const items: Item[] = []
  const lastKept = new Map<string, number>() // label -> frame index of last kept

  for (let f = 0; f < total; f++) {
    let lbl: string
    if (alphabet) {
      const seg = Math.min(ALPHABET.length - 1, Math.floor((f / total) * ALPHABET.length))
      lbl = ALPHABET[seg]
    } else {
      lbl = label!
    }
    if (lbl === 'J' || lbl === 'Z') continue // motion signs — skip for the static model

    // Thinning: keep a frame only after MIN_GAP_S since the last kept for this letter
    const last = lastKept.get(lbl) ?? -Infinity
    if (last >= 0 && (f - last) / FPS < MIN_GAP_S) continue
    const keptCount = items.filter((it) => it.label === lbl).length
    if (keptCount >= MAX_PER_LABEL) continue

    lastKept.set(lbl, f)
    items.push({ file: files[f], label: lbl })
  }
  return items
}

/* ------------------------------------------------------------------ */
/* Main                                                               */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  if (!CHROME) throw new Error('No Chromium/Chrome binary found — install chromium or set CHROME_PATH')

  const framesDir = join(tmpdir(), `signlang-frames-${Date.now()}`)
  console.log(`[extract] dumping frames from ${video} ...`)
  const items = dumpAndLabel(video!, framesDir)
  console.log(`[extract] ${items.length} candidate frames (${new Set(items.map((i) => i.label)).size} labels)`)

  const server = serve(framesDir)
  await new Promise<void>((r) => server.once('listening', r))

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    protocolTimeout: 900000, // long runs (thousands of frames) exceed the 180s default
    args: [
      '--no-sandbox', '--disable-dev-shm-usage', '--mute-audio', '--window-size=640,480',
      '--enable-unsafe-swiftshader', '--use-gl=swiftshader',
    ],
  })
  try {
    const page = await browser.newPage()
    page.on('console', (msg) => console.log('[page]', msg.type(), msg.text()))
    page.on('pageerror', (err) => console.error('[page] error:', err.message))
    await page.goto(`http://127.0.0.1:${PORT}/harness.html`, { waitUntil: 'domcontentloaded' })

    // The harness is a module — wait until it has registered the API (model
    // load happens lazily inside __extract, so this is quick).
    await page.waitForFunction(() => typeof window.__extract === 'function', { timeout: 30000 })
    console.log('[extract] harness ready — running detection in headless Chromium ...')
    const byLabel = (await page.evaluate(
      (its, minScore) => (window as unknown as { __extract: (i: unknown[], s: number) => Promise<Record<string, number[][]>> })
        .__extract(its, minScore),
      items as unknown[],
      MIN_SCORE,
    )) as Record<string, number[][]>

    mkdirSync(DATA_DIR, { recursive: true })
    let total = 0
    for (const [lbl, samples] of Object.entries(byLabel)) {
      const file = out && Object.keys(byLabel).length === 1
        ? out
        : join(DATA_DIR, `samples-${lbl}.json`)
      // MERGE with any existing samples for this letter (multi-source training)
      let merged = samples
      if (!(out && Object.keys(byLabel).length === 1) && existsSync(file)) {
        try {
          const prev = JSON.parse(readFileSync(file, 'utf8')) as { label: string; samples: number[][] }
          merged = [...(prev.samples ?? []), ...samples].slice(0, MAX_PER_LABEL + 200)
        } catch { /* corrupt/absent — start fresh */ }
      }
      writeFileSync(file, JSON.stringify({ label: lbl, samples: merged }))
      total += merged.length
      console.log(`[extract] ${lbl}: +${samples.length} (${merged.length} total) -> ${file}`)
    }
    console.log(`[extract] done — ${Object.keys(byLabel).length} labels, ${total} samples total`)
  } finally {
    await browser.close()
    server.close()
    rmSync(framesDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('[extract] FAILED:', err)
  process.exit(1)
})
