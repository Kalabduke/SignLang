/**
 * Live trajectory matcher for MOTION letters (J, Z).
 *
 * J and Z are traced in the air, so a single still frame cannot classify them.
 * This module watches the fingertip path (index tip relative to wrist) over
 * time, detects a motion burst, and matches the normalized path against the
 * reference templates built from signer videos (web/public/model/jz-templates.json).
 *
 * Same geometry contract as tools/src/extract-jz.ts — resample to 32 points
 * by arc length, center on centroid, scale to unit extent.
 */

export interface Pt {
  x: number
  y: number
}

export interface TemplateSet {
  version: number
  points: number
  letters: Record<string, Pt[][]>
}

const RESAMPLE_N = 32
const MAX_BUFFER_MS = 2000
const MIN_TRACE_MS = 250          // a real trace lasts at least this long
const MIN_TRACE_POINTS = 8        // and has at least this many tracked frames
const SPEED_FRAME = 0.03          // fingertip displacement per frame = "moving"
const MATCH_THRESHOLD = 0.55      // max mean distance to accept a match
const MARGIN = 0.85               // best letter must beat runner-up by this ratio

/** Resample a path to n points by arc length — erases timing differences. */
export function resamplePath(path: Pt[], n: number): Pt[] {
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
  let acc = 0
  let si = 0
  for (let k = 0; k < n; k++) {
    const target = (k / (n - 1)) * total
    while (si < segLens.length && acc + segLens[si] < target) {
      acc += segLens[si]
      si++
    }
    if (si >= segLens.length) { out.push(path[path.length - 1]); continue }
    const segLen = segLens[si]
    const t = segLen > 1e-9 ? (target - acc) / segLen : 0
    out.push({
      x: path[si].x + (path[si + 1].x - path[si].x) * t,
      y: path[si].y + (path[si + 1].y - path[si].y) * t,
    })
  }
  return out
}

/** Center on centroid, scale so max extent from centroid = 1. */
export function normalizePath(path: Pt[]): Pt[] | null {
  if (path.length === 0) return null
  const cx = path.reduce((s, p) => s + p.x, 0) / path.length
  const cy = path.reduce((s, p) => s + p.y, 0) / path.length
  let maxR = 0
  for (const p of path) maxR = Math.max(maxR, Math.hypot(p.x - cx, p.y - cy))
  if (maxR < 1e-6) return null
  return path.map((p) => ({ x: (p.x - cx) / maxR, y: (p.y - cy) / maxR }))
}

/** Mean point-to-point distance between two same-length normalized paths. */
export function pathDistance(a: Pt[], b: Pt[]): number {
  const n = Math.min(a.length, b.length)
  if (n === 0) return Infinity
  let sum = 0
  for (let i = 0; i < n; i++) {
    sum += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y)
  }
  return sum / n
}

export class TrajectoryMatcher {
  private templates: Record<string, Pt[][]> = {}
  private points: { x: number; y: number; t: number }[] = []
  private lastPos: { x: number; y: number; t: number } | null = null
  private tracing = false
  private traceStart = 0

  get isTracing(): boolean {
    return this.tracing
  }

  get hasTemplates(): boolean {
    return Object.keys(this.templates).length > 0
  }

  load(set: TemplateSet): void {
    this.templates = {}
    for (const [letter, paths] of Object.entries(set.letters ?? {})) {
      if (Array.isArray(paths) && paths.length > 0) this.templates[letter] = paths
    }
  }

  /** Feed one frame's fingertip position (relative to wrist). Returns a committed letter or null. */
  update(x: number, y: number, now: number = performance.now()): string | null {
    const cutoff = now - MAX_BUFFER_MS
    this.points = this.points.filter((p) => p.t >= cutoff)

    if (this.lastPos) {
      const d = Math.hypot(x - this.lastPos.x, y - this.lastPos.y)
      const moving = d > SPEED_FRAME
      if (moving && !this.tracing) {
        this.tracing = true
        this.traceStart = this.lastPos.t
        // keep a little pre-motion context for shape
        this.points = this.points.filter((p) => p.t >= this.traceStart - 150)
      } else if (!moving && this.tracing) {
        this.tracing = false
        return this.finalize(now)
      }
    }
    this.points.push({ x, y, t: now })
    this.lastPos = { x, y, t: now }
    return null
  }

  /** Hand lost — abandon any in-progress trace. */
  reset(): void {
    this.points = []
    this.lastPos = null
    this.tracing = false
  }

  private finalize(now: number): string | null {
    const traced = this.points.filter((p) => p.t >= this.traceStart)
    const dur = now - this.traceStart
    this.points = []
    this.lastPos = null
    if (traced.length < MIN_TRACE_POINTS || dur < MIN_TRACE_MS) return null

    const norm = normalizePath(resamplePath(traced.map((p) => ({ x: p.x, y: p.y })), RESAMPLE_N))
    if (!norm) return null

    const scores: { letter: string; d: number }[] = []
    for (const [letter, tpls] of Object.entries(this.templates)) {
      let best = Infinity
      for (const t of tpls) best = Math.min(best, pathDistance(norm, t))
      scores.push({ letter, d: best })
    }
    scores.sort((a, b) => a.d - b.d)
    const best = scores[0]
    const second = scores[1]
    if (!second) return best.d < MATCH_THRESHOLD ? best.letter : null
    if (best.d < MATCH_THRESHOLD && best.d < second.d * MARGIN) return best.letter
    return null
  }
}
