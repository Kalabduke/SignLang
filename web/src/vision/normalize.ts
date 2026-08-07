/**
 * Landmark normalization — the shared contract both SignLang platforms use.
 *
 * Input: 21 MediaPipe hand landmarks (x, y, z normalized to image space).
 * Output: a 63-float feature vector (21 landmarks × x,y,z), centered on the
 * wrist and scaled by hand size, so recognition works at any camera distance.
 */

export interface Landmark {
  x: number
  y: number
  z: number
}

export type Features = number[]

/** Index of the wrist landmark in MediaPipe's 21-point hand topology. */
const WRIST = 0

/**
 * Normalize landmarks → 63-float feature vector.
 * Returns an empty array when fewer than 21 landmarks are present.
 */
export function normalizeLandmarks(landmarks: Landmark[]): Features {
  if (!landmarks || landmarks.length < 21) return []

  const wrist = landmarks[WRIST]

  // Scale by the farthest landmark from the wrist (hand "radius").
  let maxDist = 0
  for (const lm of landmarks) {
    const dx = lm.x - wrist.x
    const dy = lm.y - wrist.y
    const dz = (lm.z ?? 0) - (wrist.z ?? 0)
    const d = Math.hypot(dx, dy, dz)
    if (d > maxDist) maxDist = d
  }
  const scale = maxDist > 1e-6 ? maxDist : 1

  const out: number[] = []
  for (const lm of landmarks) {
    out.push((lm.x - wrist.x) / scale)
    out.push((lm.y - wrist.y) / scale)
    out.push(((lm.z ?? 0) - (wrist.z ?? 0)) / scale)
  }
  return out
}

/** Euclidean distance between two feature vectors (used by KNN). */
export function euclidean(a: Features, b: Features): number {
  let sum = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i]
    sum += d * d
  }
  return Math.sqrt(sum)
}
