/**
 * Route A — Kaggle "asl-fingerspelling" → labeled samples.
 *
 * The Kaggle competition dataset ships PRE-COMPUTED MediaPipe landmarks
 * (21x3 per frame) as .parquet files, so no video processing is needed.
 * We keep only single-letter sequences (static letters; J/Z excluded because
 * they are motion signs a single-frame KNN cannot learn).
 *
 * Requirements:
 *   1. A free Kaggle account -> Settings -> API -> "Create New Token"
 *   2. Save the downloaded kaggle.json to ~/.kaggle/kaggle.json
 *   3. tsx kaggle-subset.ts [--per-letter 150]
 *
 * Output: tools/data/samples-<LETTER>.json for each letter
 * (exactly the same format extract.ts writes, so train.ts merges them).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { open } from 'node:fs/promises'
import { parquetRead } from 'hyparquet'
import { normalizeLandmarks } from '../../web/src/vision/normalize.js'

const ROOT = join(import.meta.dirname, '..', '..')
const DATA_DIR = join(ROOT, 'tools', 'data')
const COMP = 'asl-fingerspelling'
const API = 'https://www.kaggle.com/api/v1/competitions'

const args = process.argv.slice(2)
const get = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const PER_LETTER = parseInt(get('--per-letter') ?? '150', 10)
const MAX_FRAMES_PER_SEQ = 60

const credsPath = join(homedir(), '.kaggle', 'kaggle.json')
if (!existsSync(credsPath)) {
  console.error(`
[Kaggle] ~/.kaggle/kaggle.json not found.
Setup (2 minutes, free):
  1. Sign in at kaggle.com -> Settings -> API -> "Create New Token"
  2. Save the downloaded kaggle.json as ~/.kaggle/kaggle.json
  3. Re-run this script.
`)
  process.exit(1)
}

const { username, key } = JSON.parse(readFileSync(credsPath, 'utf8'))
const auth = `Basic ${Buffer.from(`${username}:${key}`).toString('base64')}`

async function fetchUrl(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { Authorization: auth } })
  if (!res.ok) throw new Error(`Kaggle API ${res.status} for ${url}`)
  return res
}

/* Minimal CSV parser (handles quoted fields) */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cur = ''
  let inQ = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++ } else inQ = false
      } else cur += c
    } else if (c === '"') inQ = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = '' }
    else if (c !== '\r') cur += c
  }
  if (cur || row.length) { row.push(cur); rows.push(row) }
  return rows.filter((r) => r.length && r.some((x) => x.trim() !== ''))
}

async function readParquetRows(path: string): Promise<Record<string, unknown>[]> {
  const file = await open(path, 'r')
  const rows: Record<string, unknown>[] = []
  try {
    await parquetRead({
      file,
      onComplete: (data) => {
        for (const r of data) rows.push(r as Record<string, unknown>)
      },
    })
  } finally {
    await file.close()
  }
  return rows
}

function landmarksToFeatures(row: Record<string, unknown>): number[] | null {
  const presence = Number(row.presence ?? 1)
  const integrity = Number(row.integrity ?? 1)
  if (presence < 0.6 || integrity < 0.6) return null
  const lms = row.landmarks as Array<{ x: number; y: number; z: number }>
  if (!Array.isArray(lms) || lms.length < 21) return null
  const feats = normalizeLandmarks(lms.slice(0, 21).map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 })))
  return feats.length === 63 ? feats : null
}

/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  mkdirSync(DATA_DIR, { recursive: true })

  console.log('[Kaggle] downloading train.csv ...')
  const csvRes = await fetchUrl(`${API}/data-download/${COMP}/train.csv`)
  const csvText = await csvRes.text()
  const rows = parseCsv(csvText)
  const header = rows[0]
  const iSeq = header.indexOf('sequence_id')
  const iPart = header.indexOf('participant_id')
  const iPhrase = header.indexOf('phrase')

  const wanted = new Map<string, { participant: string; letter: string }>()
  for (let r = 1; r < rows.length; r++) {
    const phrase = (rows[r][iPhrase] ?? '').trim().toUpperCase()
    // Keep only single static letters (A-Z minus J/Z)
    if (/^[A-IK-Y]$/.test(phrase)) {
      const seq = rows[r][iSeq]
      if (!wanted.has(seq)) wanted.set(seq, { participant: rows[r][iPart], letter: phrase })
    }
  }
  const byLetter = new Map<string, string[]>()
  for (const [seq, meta] of wanted) {
    const list = byLetter.get(meta.letter) ?? []
    list.push(seq)
    byLetter.set(meta.letter, list)
  }
  console.log(`[Kaggle] ${wanted.size} single-letter sequences found across ${byLetter.size} letters`)

  const tmpDir = join(DATA_DIR, '_kaggle_tmp')
  mkdirSync(tmpDir, { recursive: true })
  const perLetterSamples = new Map<string, number[][]>()

  for (const [letter, seqs] of [...byLetter.entries()].sort()) {
    const chosen = seqs.slice(0, PER_LETTER)
    const samples: number[][] = []
    let done = 0
    for (const seq of chosen) {
      const meta = wanted.get(seq)!
      const ref = `train_landmarks/${meta.participant}/${seq}.parquet`
      const local = join(tmpDir, `${letter}-${seq}.parquet`)
      try {
        const res = await fetchUrl(`${API}/data-download/${COMP}/${ref}`)
        if (!res.ok) continue
        const buf = Buffer.from(await res.arrayBuffer())
        writeFileSync(local, buf)
        const rows = await readParquetRows(local)
        // Sample frames evenly across the sequence
        const stride = Math.max(1, Math.floor(rows.length / MAX_FRAMES_PER_SEQ))
        for (let i = 0; i < rows.length; i += stride) {
          const feats = landmarksToFeatures(rows[i])
          if (feats) samples.push(feats)
        }
        rmSync(local, { force: true })
      } catch {
        rmSync(local, { force: true })
      }
      done++
      if (done % 25 === 0) process.stdout.write(`  ${letter}: ${done}/${chosen.length} seqs\r`)
    }
    console.log(`\n[Kaggle] ${letter}: ${samples.length} samples from ${chosen.length} sequences`)
    if (samples.length > 0) perLetterSamples.set(letter, samples)
  }

  rmSync(tmpDir, { recursive: true, force: true })

  for (const [letter, samples] of perLetterSamples) {
    writeFileSync(join(DATA_DIR, `samples-${letter}.json`), JSON.stringify({ label: letter, samples }))
  }
  console.log(`[Kaggle] done — ${perLetterSamples.size} letters written to tools/data/samples-*.json`)
}

main().catch((err) => {
  console.error('[Kaggle] FAILED:', err)
  process.exit(1)
})
