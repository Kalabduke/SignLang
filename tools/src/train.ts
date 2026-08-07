/**
 * KNN trainer for SignLang.
 *
 * Merges all tools/data/samples-*.json files, runs a stratified holdout
 * accuracy evaluation, and writes the app-loadable model:
 *     web/public/model/alphabet.json
 *        { "version": 1, "sources": [...], "samples": [ { label, features }, ... ] }
 * which is exactly what the web app's KnnClassifier.load() accepts.
 *
 * Usage: tsx train.ts [--cap <per-label cap>] [--test <test fraction>]
 */

import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..', '..')
const DATA_DIR = join(ROOT, 'tools', 'data')
const MODEL_DIR = join(ROOT, 'web', 'public', 'model')
const K = 5

const args = process.argv.slice(2)
const get = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const CAP = parseInt(get('--cap') ?? '600', 10)
const TEST = parseFloat(get('--test') ?? '0.2')

interface RawSample { label: string; samples: number[][] }
interface ModelSample { label: string; features: number[] }

/* Deterministic PRNG (mulberry32) so runs are reproducible */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function euclidean(a: number[], b: number[]): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i]
    sum += d * d
  }
  return Math.sqrt(sum)
}

function knnPredict(train: ModelSample[], feats: number[], k: number): string {
  const dists = train
    .map((s, i) => ({ i, d: euclidean(feats, s.features) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, Math.min(k, train.length))
  const votes = new Map<string, number>()
  for (const { i, d } of dists) {
    const w = 1 / (d + 1e-6)
    votes.set(train[i].label, (votes.get(train[i].label) ?? 0) + w)
  }
  return [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0]
}

/* ------------------------------------------------------------------ */

const files = readdirSync(DATA_DIR)
  .filter((f) => /^samples-.*\.json$/.test(f))
  .sort()
if (files.length === 0) {
  console.error('No samples-*.json found in tools/data. Run extract.ts first.')
  process.exit(1)
}

const raw: RawSample[] = files.map((f) =>
  JSON.parse(readFileSync(join(DATA_DIR, f), 'utf8')) as RawSample,
)

// Merge per label with even-stride capping
const byLabel = new Map<string, number[][]>()
for (const r of raw) {
  const cur = byLabel.get(r.label) ?? []
  cur.push(...r.samples)
  byLabel.set(r.label, cur)
}

const labels = [...byLabel.keys()].sort()
const rng = mulberry32(42)

const train: ModelSample[] = []
const test: { label: string; features: number[] }[] = []

const report: string[] = []
report.push(`SignLang KNN training report (k=${K}, cap=${CAP}, test=${TEST})`)
report.push(`Sources: ${files.join(', ')}`)
report.push('')

const perLabelStats: { label: string; total: number; correct: number }[] = []

for (const lbl of labels) {
  const samples = byLabel.get(lbl)!
  // even-stride cap keeps spread across the whole clip
  const stride = Math.max(1, Math.ceil(samples.length / CAP))
  const capped: number[][] = []
  for (let i = 0; i < samples.length; i += stride) capped.push(samples[i])
  if (capped.length > CAP) capped.length = CAP

  // stratified split
  const nTest = Math.max(1, Math.round(capped.length * TEST))
  const idx = capped.map((_, i) => i).sort(() => rng() - 0.5)
  const testIdx = new Set(idx.slice(0, nTest))
  capped.forEach((feats, i) => {
    const s = { label: lbl, features: feats }
    if (testIdx.has(i)) test.push(s)
    else train.push(s)
  })
  perLabelStats.push({ label: lbl, total: capped.length, correct: 0 })
}

// Evaluate
let correct = 0
for (const t of test) {
  const pred = knnPredict(train, t.features, K)
  if (pred === t.label) {
    correct++
    perLabelStats.find((p) => p.label === t.label)!.correct++
  }
}

report.push(`Train samples: ${train.length} | Test samples: ${test.length}`)
report.push(`Overall accuracy: ${((correct / test.length) * 100).toFixed(1)}% (${correct}/${test.length})`)
report.push('')
report.push('Per-letter accuracy:')
for (const s of perLabelStats) {
  const n = Math.max(1, Math.round(s.total * TEST))
  report.push(`  ${s.label}: ${((s.correct / n) * 100).toFixed(0)}% (${s.correct}/${n} of ${s.total} samples)`)
}
report.push('')
report.push(`Model: ${train.length} samples across ${labels.length} letters -> web/public/model/alphabet.json`)

console.log(report.join('\n'))
writeFileSync(join(DATA_DIR, 'report.txt'), report.join('\n'))

// Write model
const sources = files.map((f) => f.replace(/^samples-/, '').replace(/\.json$/, ''))
mkdirSync(MODEL_DIR, { recursive: true })
const model = { version: 1, sources, k: K, samples: train as ModelSample[] }
writeFileSync(join(MODEL_DIR, 'alphabet.json'), JSON.stringify(model))
console.log(`[train] model written: web/public/model/alphabet.json (${(JSON.stringify(model).length / 1024).toFixed(0)} KB)`)
