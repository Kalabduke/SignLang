/**
 * J/Z trajectory template builder.
 *
 * J and Z are MOTION letters — the fingertip traces the letter shape in the
 * air, so a single still frame cannot classify them. This script extracts the
 * fingertip path (index tip relative to wrist) from the J and Z segments of
 * alphabet videos, isolates the motion bursts, and normalizes them into
 * reference templates the web app matches against live.
 *
 * Usage:
 *   tsx extract-jz.ts --video <alphabet.mp4> [--more --video <other.mp4>]
 *
 * Output: web/public/model/jz-templates.json
 *   { version: 1, points: 32, letters: { J: [path, ...], Z: [path, ...] } }
 *   path = [ {x,y} x 32 ]  (centered on centroid, scaled to unit extent)
 */

import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, extname, normalize as normPath } from 'node:path'
import puppeteer from 'puppeteer-core'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const FPS = 10                   // finer sampling for smooth trajectories
const MAX_W = 320
const MIN_SCORE = 0.6
const SPEED_THRESHOLD = 0.012    // per-frame fingertip displacement (image units) = "moving"
const MIN_BURST = 5              // min points in a motion burst
const MAX_CANDIDATES = 8         // templates per letter
const N = 32                     // resampled path length

const ROOT = join(import.meta.dirname, '..', '..')
const WEB_PUBLIC = join(ROOT, 'web', 'public')
const VENDOR_BUNDLE = join(ROOT, 'web', 'node_modules', '@mediapipe', 'tasks-vision', 'vision_bundle.mjs')
const PORT = 8878

const CHROME =
  ['/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/snap/bin/chromium', '/usr/bin/chrome'].find((p) => existsSync(p))

/* ------------------------------------------------------------------ */
/* CLI: --video X (repeatable)                                        */
/* ------------------------------------------------------------------ */

const args = process.argv.slice(2)
const get = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const videos: string[] = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--video' && args[i + 1]) videos.push(args[i + 1])
}
if (videos.length === 0 || videos.some((v) => !existsSync(v))) {
  console.error('Usage: tsx extract-jz.ts --video <alphabet.mp4> [--video <other.mp4> ...]')
  process.exit(1)
}

/* ------------------------------------------------------------------ */
/* Static server (same as extract.ts)                                 */
/* ------------------------------------------------------------------ */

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
      else if (url.startsWith('/wasm/')) file = join(WEB_PUBLIC, 'wasm', url.slice('/wasm/'.length))
      else if (url.startsWith('/models/')) file = join(WEB_PUBLIC, 'models', url.slice('/models/'.length))
      else if (url.startsWith('/frames/')) file = join(framesDir, url.slice('/frames/'.length))
      else { res.writeHead(404); res.end('not found'); return }

      const safe = normPath(file)
      const ALLOWED = [normPath(join(ROOT, 'tools')), normPath(WEB_PUBLIC), normPath(join(ROOT, 'web')), normPath(framesDir)]
      if (!ALLOWED.some((base) => safe.startsWith(base))) { res.writeHead(403); res.end('forbidden'); return }
      if (!existsSync(safe) || !statSync(safe).isFile()) { res.writeHead(404); res.end('missing'); return }
      res.writeHead(200, { 'content-type': MIME[extname(safe)] ?? 'application/octet-stream' })
      res.end(readFileSync(safe))
    } catch { res.writeHead(500); res.end('error') }
  })
  server.listen(PORT, '127.0.0.1')
  return server
}

/* ------------------------------------------------------------------ */
/* Geometry helpers (same contract as the web matcher)                */
/* ------------------------------------------------------------------ */

interface Pt { x: number; y: number; label?: string }

/** Resample a path to N points by arc-length so timing differences vanish. */
function resample(path: Pt[], n: number): Pt[] {
  if (path.length === 0) return []
  if (path.length === 1) return Array.from({ length: n }, () => path[0])
  const segLens: number[] = []
  let total = 0
  for (let i = 1; i < path.length; i++) {
    const d = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y)
    segLens.push(d)
    total += d
  }
  if (total < 1e-9) return Array.from({ length: n }, () => path[0])
  const out: Pt[] = []
  let target = 0
  let acc = 0
  let si = 0
  for (let k = 0; k < n; k++) {
    target = (k / (n - 1)) * total
    while (si < segLens.length && acc + segLens[si] < target) {
      acc += segLens[si]
      si++
    }
    if (si >= segLens.length) { out.push(path[path.length - 1]); continue }
    const segLen = segLens[si]
    const t = segLen > 1e-9 ? (target - acc) / segLen : 0
    out.push({ x: path[si].x + (path[si + 1].x - path[si].x) * t, y: path[si].y + (path[si + 1].y - path[si].y) * t })
  }
  return out
}

/** Center on centroid, scale so the max extent from centroid = 1. */
function normalizePath(path: Pt[]): Pt[] | null {
  if (path.length === 0) return null
  const cx = path.reduce((s, p) => s + p.x, 0) / path.length
  const cy = path.reduce((s, p) => s + p.y, 0) / path.length
  let maxR = 0
  for (const p of path) maxR = Math.max(maxR, Math.hypot(p.x - cx, p.y - cy))
  if (maxR < 1e-6) return null
  return path.map((p) => ({ x: (p.x - cx) / maxR, y: (p.y - cy) / maxR }))
}

/** Split a fingertip sequence into motion bursts (consecutive moving frames). */
function extractBursts(pts: Pt[]): Pt[][] {
  const bursts: Pt[][] = []
  let cur: Pt[] = []
  for (let i = 0; i < pts.length; i++) {
    const moving = i > 0
      ? Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) > SPEED_THRESHOLD
      : false
    if (moving) {
      if (cur.length === 0 && i > 0) cur.push(pts[i - 1]) // include the point where motion began
      cur.push(pts[i])
    } else {
      if (cur.length >= MIN_BURST) bursts.push(cur)
      cur = []
    }
  }
  if (cur.length >= MIN_BURST) bursts.push(cur)
  return bursts
}

/** Majority label of a burst's points (harness tags each point with its letter). */
function burstLabel(burst: Pt[]): string {
  const counts: Record<string, number> = {}
  for (const p of burst) {
    if (p.label) counts[p.label] = (counts[p.label] ?? 0) + 1
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'J'
}

/* ------------------------------------------------------------------ */
/* Main                                                               */
/* ------------------------------------------------------------------ */

interface Item { file: string; label: string }

async function main(): Promise<void> {
  if (!CHROME) throw new Error('No Chromium found')

  const framesDir = join(tmpdir(), `signlang-jz-${Date.now()}`)
  mkdirSync(framesDir, { recursive: true })

  const templates: Record<string, Pt[][]> = { J: [], Z: [] }

  const server = serve(framesDir)
  await new Promise<void>((r) => server.once('listening', r))

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    protocolTimeout: 900000,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio',
      '--enable-unsafe-swiftshader', '--use-gl=swiftshader'],
  })
  try {
    const page = await browser.newPage()
    page.on('pageerror', (err) => console.error('[page]', err.message))
    await page.goto(`http://127.0.0.1:${PORT}/harness.html`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => typeof window.__extractPath === 'function', { timeout: 30000 })

    // Process each video independently so bursts stay cleanly attributed.
    for (let v = 0; v < videos.length; v++) {
      const video = videos[v]
      const sub = join(framesDir, `v${v}`)
      mkdirSync(sub, { recursive: true })
      const res = spawnSync(
        'ffmpeg',
        ['-y', '-i', video, '-vf', `fps=${FPS},scale=${MAX_W}:-1`, join(sub, 'frame_%04d.png')],
        { stdio: ['ignore', 'ignore', 'pipe'] },
      )
      if (res.status !== 0) throw new Error(`ffmpeg failed for ${video}`)
      const files = readdirSync(sub).filter((f) => f.endsWith('.png')).sort()
      const total = files.length
      console.log(`[jz] ${video}: ${total} frames`)

      const items: Item[] = []
      for (let f = 0; f < total; f++) {
        const seg = Math.min(25, Math.floor((f / total) * 26))
        const letter = ALPHABET[seg]
        if (letter === 'J' || letter === 'Z') items.push({ file: `v${v}/${files[f]}`, label: letter })
      }
      console.log(`[jz]   ${items.length} J/Z candidate frames`)

      const pts = (await page.evaluate(
        (its, minScore) => (window as unknown as { __extractPath: (i: unknown[], s: number) => Promise<{ x: number; y: number; label: string }[]> })
          .__extractPath(its, minScore),
        items as unknown[],
        MIN_SCORE,
      )) as Pt[]
      console.log(`[jz]   fingertip sequence: ${pts.length} points`)
      if (pts.length === 0) continue

      const bursts = extractBursts(pts)
      console.log(`[jz]   ${bursts.length} motion bursts`)

      // The real letter trace is among the LONGEST bursts — talking/gesturing
      // makes many short spurious ones. Keep the top-K longest per letter.
      const byLetter = new Map<string, Pt[][]>()
      for (const burst of bursts) {
        const letter = burstLabel(burst)
        const list = byLetter.get(letter) ?? []
        list.push(burst)
        byLetter.set(letter, list)
      }
      for (const [letter, list] of byLetter) {
        const top = list.sort((a, b) => b.length - a.length).slice(0, 4)
        for (const burst of top) {
          const norm = normalizePath(resample(burst, N))
          if (norm && templates[letter] && templates[letter].length < MAX_CANDIDATES) {
            templates[letter].push(norm)
          }
        }
      }
    }

    console.log(`[jz] templates — J: ${templates.J.length}, Z: ${templates.Z.length}`)
    if (templates.J.length === 0 || templates.Z.length === 0) {
      throw new Error(`Missing templates — J:${templates.J.length} Z:${templates.Z.length}`)
    }

    const outDir = join(WEB_PUBLIC, 'model')
    mkdirSync(outDir, { recursive: true })
    const out = { version: 1, points: N, letters: templates }
    writeFileSync(join(outDir, 'jz-templates.json'), JSON.stringify(out))
    console.log(`[jz] written web/public/model/jz-templates.json`)
  } finally {
    await browser.close()
    server.close()
    rmSync(framesDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('[jz] FAILED:', err)
  process.exit(1)
})
