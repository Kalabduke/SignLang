/**
 * MediaPipe HandLandmarker wrapper — Phase 1.
 *
 * Loads the HandLandmarker task (served from /models) with the WASM
 * runtime from /wasm, then runs a requestAnimationFrame detection loop
 * over the live camera feed, emitting normalized landmarks per frame.
 */

import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import type { Landmark } from './normalize'

export interface TrackedHand {
  landmarks: Landmark[]
  score: number
}

export type HandsCallback = (hands: TrackedHand[]) => void

const WASM_PATH = `${import.meta.env.BASE_URL ?? '/'}wasm`
const MODEL_PATH = `${import.meta.env.BASE_URL ?? '/'}models/hand_landmarker.task`

let cachedLandmarker: HandLandmarker | null = null

/** Create (and cache) the HandLandmarker instance. */
export async function getHandLandmarker(): Promise<HandLandmarker> {
  if (cachedLandmarker) return cachedLandmarker
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH)
  cachedLandmarker = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: MODEL_PATH,
      delegate: 'GPU',
    },
    runningMode: 'VIDEO',
    numHands: 2,
  })
  return cachedLandmarker
}

/** Stream live landmark detections from a <video> element. */
export class HandTracker {
  private landmarker: HandLandmarker | null = null
  private raf = 0
  private running = false
  private lastVideoTime = -1

  onHands: HandsCallback | null = null

  async start(video: HTMLVideoElement): Promise<void> {
    if (this.running) return
    this.landmarker = await getHandLandmarker()
    this.running = true
    this.lastVideoTime = -1
    const tick = (): void => {
      if (!this.running) return
      this.raf = requestAnimationFrame(tick)
      this.detect(video)
    }
    this.raf = requestAnimationFrame(tick)
  }

  stop(): void {
    this.running = false
    cancelAnimationFrame(this.raf)
  }

  /** Detect only on new video frames — MediaPipe VIDEO mode requires it. */
  private detect(video: HTMLVideoElement): void {
    if (!this.landmarker || video.readyState < 2) return
    const now = video.currentTime
    if (now === this.lastVideoTime) return
    this.lastVideoTime = now
    try {
      const result = this.landmarker.detectForVideo(video, performance.now())
      const hands: TrackedHand[] = (result.landmarks ?? []).map((lms, i) => ({
        landmarks: lms.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z ?? 0 })),
        score: result.handedness?.[i]?.[0]?.score ?? 0,
      }))
      this.onHands?.(hands)
    } catch {
      // transient detect errors are non-fatal; continue next frame
    }
  }
}
