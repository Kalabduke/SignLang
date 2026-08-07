/**
 * In-app KNN classifier — Phase 1 recognition.
 *
 * Stores labeled landmark samples (63-float vectors) and predicts the
 * top-N nearest labels with distance-weighted confidence. Runs fully
 * in the browser; samples can be exported/imported as JSON.
 */

import { euclidean, type Features } from '../vision/normalize'

export interface Sample {
  label: string
  features: Features
}

export interface Prediction {
  label: string
  confidence: number
}

export class KnnClassifier {
  samples: Sample[] = []
  k = 5

  get size(): number {
    return this.samples.length
  }

  add(label: string, features: Features): void {
    this.samples.push({ label, features: [...features] })
  }

  clear(): void {
    this.samples = []
  }

  /** Predict the top-N labels with distance-weighted confidence. */
  predict(features: Features, topN = 3): Prediction[] {
    if (this.samples.length === 0) return []

    const distances = this.samples
      .map((s, i) => ({ i, d: euclidean(features, s.features) }))
      .sort((a, b) => a.d - b.d)

    const k = Math.min(this.k, distances.length)

    // Inverse-distance voting: closer neighbors count more.
    const votes = new Map<string, { weight: number; count: number }>()
    for (let j = 0; j < k; j++) {
      const sample = this.samples[distances[j].i]
      const w = 1 / (distances[j].d + 1e-6)
      const v = votes.get(sample.label) ?? { weight: 0, count: 0 }
      v.weight += w
      v.count += 1
      votes.set(sample.label, v)
    }

    const ranked = [...votes.entries()].sort((a, b) => b[1].weight - a[1].weight)
    const total = ranked.reduce((s, [, v]) => s + v.weight, 0)
    return ranked
      .slice(0, topN)
      .map(([label, v]) => ({
        label,
        confidence: total > 0 ? v.weight / total : 0,
      }))
  }

  serialize(): Sample[] {
    return this.samples.map((s) => ({ label: s.label, features: [...s.features] }))
  }

  load(samples: Sample[]): void {
    this.samples = samples.map((s) => ({ label: s.label, features: [...s.features] }))
  }
}
