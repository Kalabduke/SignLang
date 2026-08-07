import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HandTracker } from './vision/handTracker'
import { normalizeLandmarks, type Landmark } from './vision/normalize'
import { KnnClassifier, type Sample } from './ml/knn'
import { TrajectoryMatcher, type TemplateSet } from './vision/trajectory'
import { speak, stopSpeaking } from './speech/speech'

type Mode = 'recognize' | 'teach'
type Tab = 'train' | 'recognize'

const STORAGE_KEY = 'signlang-samples-v1'
const MODEL_URL = `${import.meta.env.BASE_URL ?? '/'}model/alphabet.json`
const JZ_URL = `${import.meta.env.BASE_URL ?? '/'}model/jz-templates.json`
const WORDS_URL = `${import.meta.env.BASE_URL ?? '/'}words/common.json`
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const VOTE_WINDOW = 5
const VOTE_REQUIRED = 4
const COMMIT_COOLDOWN_MS = 900

/** MediaPipe 21-point hand topology — draw connections between them. */
const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
]

function App() {
  const [mode, setMode] = useState<Mode>('recognize')
  const [tab, setTab] = useState<Tab>('train')
  const [cameraOn, setCameraOn] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [modelLoading, setModelLoading] = useState(false)
  const [selectedLetter, setSelectedLetter] = useState('A')
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [sentence, setSentence] = useState('')
  const [predictions, setPredictions] = useState<{ label: string; confidence: number }[]>([])
  const [samplesTotal, setSamplesTotal] = useState(0)
  const [modelInfo, setModelInfo] = useState<{ letters: number; samples: number } | null>(null)
  const [jzReady, setJzReady] = useState(false)
  const [tracing, setTracing] = useState(false)
  const [wordSuggestions, setWordSuggestions] = useState<string[]>([])

  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const trackerRef = useRef<HandTracker | null>(null)
  const knnRef = useRef(new KnnClassifier())
  const trajectoryRef = useRef(new TrajectoryMatcher())
  const wordsRef = useRef<string[]>([])
  const baseSamplesRef = useRef<Sample[]>([]) // shipped pre-trained model
  const userSamplesRef = useRef<Sample[]>([])  // manual training, persisted to localStorage
  const streamRef = useRef<MediaStream | null>(null)
  const latestHandRef = useRef<Landmark[] | null>(null)
  const voteBufferRef = useRef<string[]>([])
  const lastCommitRef = useRef<{ label: string; time: number }>({ label: '', time: 0 })
  const lastPredictRenderRef = useRef(0)

  // ---------- persistence ----------
  const persist = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(userSamplesRef.current))
    } catch {
      /* quota — ignore */
    }
  }, [])

  const rebuildCounts = useCallback(() => {
    const c: Record<string, number> = {}
    for (const s of knnRef.current.samples) c[s.label] = (c[s.label] ?? 0) + 1
    setCounts(c)
    setSamplesTotal(knnRef.current.samples.length)
  }, [])

  // Combine shipped model + manual samples into the live classifier.
  const rebuild = useCallback(() => {
    knnRef.current.load([...baseSamplesRef.current, ...userSamplesRef.current])
    rebuildCounts()
  }, [rebuildCounts])

  // ---------- camera ----------
  const stopCamera = useCallback(() => {
    trackerRef.current?.stop()
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraOn(false)
    latestHandRef.current = null
  }, [])

  const startCamera = useCallback(async () => {
    setCameraError('')
    setModelLoading(true)
    try {
      // Video-only first — fastest to open, no mic permission prompt.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => {})
      }
      const tracker = new HandTracker()
      tracker.onHands = handleHands
      trackerRef.current = tracker
      await tracker.start(videoRef.current!)
      setCameraOn(true)
    } catch (err) {
      const name = (err as DOMException)?.name ?? ''
      setCameraError(
        name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access in your browser and try again.'
          : 'Could not start the camera. Check that a camera is connected and permissions are allowed.',
      )
    } finally {
      setModelLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---------- per-frame detection ----------
  const handleHands = useCallback(
    (hands: { landmarks: Landmark[]; score: number }[]) => {
      const first = hands[0]
      const ctx = canvasRef.current?.getContext('2d')
      const canvas = canvasRef.current
      const video = videoRef.current
      if (canvas && video && video.videoWidth) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
      }
      if (ctx) {
        ctx.clearRect(0, 0, canvas?.width ?? 0, canvas?.height ?? 0)
        if (first) drawHand(ctx, first.landmarks, canvas?.width ?? 0, canvas?.height ?? 0)
      }

      if (!first) {
        latestHandRef.current = null
        trajectoryRef.current.reset()
        setTracing(false)
        return
      }
      const features = normalizeLandmarks(first.landmarks)
      latestHandRef.current = first.landmarks
      if (features.length === 0) return

      // J/Z are MOTION letters — feed the fingertip path to the trajectory matcher.
      const wrist = first.landmarks[0]
      const tip = first.landmarks[8]
      const motionLetter = trajectoryRef.current.hasTemplates
        ? trajectoryRef.current.update(tip.x - wrist.x, tip.y - wrist.y)
        : null
      setTracing(trajectoryRef.current.isTracing)
      if (motionLetter) {
        lastCommitRef.current = { label: motionLetter, time: performance.now() }
        voteBufferRef.current = []
        setSentence((s) => s + motionLetter)
      }

      // While tracing a motion letter, suppress static KNN commits (mid-trace
      // poses look like other letters).
      if (trajectoryRef.current.isTracing) return

      const knn = knnRef.current
      if (knn.size === 0) return
      const top = knn.predict(features, 3)
      const best = top[0]

      // Vote: commit a letter only when stable across the window.
      if (best && best.confidence >= 0.45) {
        const buf = voteBufferRef.current
        buf.push(best.label)
        if (buf.length > VOTE_WINDOW) buf.shift()
        const agree = buf.filter((l) => l === best.label).length
        const now = performance.now()
        const last = lastCommitRef.current
        if (
          agree >= VOTE_REQUIRED &&
          (best.label !== last.label || now - last.time > COMMIT_COOLDOWN_MS)
        ) {
          lastCommitRef.current = { label: best.label, time: now }
          voteBufferRef.current = []
          setSentence((s) => s + best.label)
        }
      }

      // Throttle React prediction re-render to ~10fps.
      const nowTs = performance.now()
      if (nowTs - lastPredictRenderRef.current > 100) {
        lastPredictRenderRef.current = nowTs
        setPredictions(top)
      }
    },
    [],
  )

  // ---------- training (manual samples layer on top of the shipped model) ----------
  const recordSample = useCallback(() => {
    const features = normalizeLandmarks(latestHandRef.current ?? [])
    if (features.length === 0) return
    userSamplesRef.current.push({ label: selectedLetter, features })
    persist()
    rebuild()
  }, [selectedLetter, persist, rebuild])

  const clearLetter = useCallback(() => {
    userSamplesRef.current = userSamplesRef.current.filter((s) => s.label !== selectedLetter)
    persist()
    rebuild()
  }, [selectedLetter, persist, rebuild])

  const clearAll = useCallback(() => {
    userSamplesRef.current = []
    persist()
    rebuild()
  }, [persist, rebuild])

  const exportSamples = useCallback(() => {
    const blob = new Blob([JSON.stringify(userSamplesRef.current, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'signlang-samples.json'
    a.click()
    URL.revokeObjectURL(url)
  }, [])

  const importSamples = useCallback(
    (file: File) => {
      const reader = new FileReader()
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result)) as Sample[]
          if (!Array.isArray(data)) throw new Error('bad format')
          userSamplesRef.current = data.filter((s) => s.label && Array.isArray(s.features))
          persist()
          rebuild()
        } catch {
          setCameraError('Could not read that file — expected a SignLang samples JSON.')
        }
      }
      reader.readAsText(file)
    },
    [persist, rebuild],
  )

  // ---------- sentence & word suggestions ----------
  const backspace = useCallback(() => setSentence((s) => s.slice(0, -1)), [])
  const clearSentence = useCallback(() => setSentence(''), [])
  const speakSentence = useCallback(() => speak(sentence), [sentence])
  const addSpace = useCallback(() => setSentence((s) => s + ' '), [])

  // Last token being typed — used to suggest matching words.
  const currentToken = useMemo(() => {
    const parts = sentence.split(' ')
    return parts[parts.length - 1] ?? ''
  }, [sentence])

  useEffect(() => {
    const tok = currentToken.toLowerCase()
    if (tok.length < 2) {
      setWordSuggestions([])
      return
    }
    const matches = wordsRef.current
      .filter((w) => w.length > tok.length && w.startsWith(tok))
      .slice(0, 6)
    setWordSuggestions(matches)
  }, [currentToken])

  const completeWord = useCallback(
    (word: string) => {
      setSentence((s) => s.slice(0, s.length - currentToken.length) + word + ' ')
      setWordSuggestions([])
    },
    [currentToken],
  )

  // ---------- boot: load shipped model + manual samples, cleanup ----------
  useEffect(() => {
    let cancelled = false
    void (async () => {
      // 1) Pre-trained model shipped with the build (if present)
      try {
        const res = await fetch(MODEL_URL)
        if (res.ok) {
          const model = (await res.json()) as { samples?: Sample[] }
          const samples = (model.samples ?? []).filter((s) => s.label && Array.isArray(s.features))
          if (samples.length > 0) {
            baseSamplesRef.current = samples
            setModelInfo({
              letters: new Set(samples.map((s) => s.label)).size,
              samples: samples.length,
            })
          }
        }
      } catch {
        /* no model on this host — manual training only */
      }
      // 2) J/Z motion-letter templates
      try {
        const jzRes = await fetch(JZ_URL)
        if (jzRes.ok) {
          const jz = (await jzRes.json()) as TemplateSet
          trajectoryRef.current.load(jz)
          setJzReady(true)
        }
      } catch {
        /* J/Z templates optional — static letters still work */
      }
      // 3) Common words for word suggestions
      try {
        const wRes = await fetch(WORDS_URL)
        if (wRes.ok) {
          const words = (await wRes.json()) as string[]
          if (Array.isArray(words)) wordsRef.current = words
        }
      } catch {
        /* suggestions optional */
      }
      // 4) User's own manual samples
      try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (raw) {
          const data = JSON.parse(raw) as Sample[]
          if (Array.isArray(data)) {
            userSamplesRef.current = data.filter((s) => s.label && Array.isArray(s.features))
          }
        }
      } catch {
        /* ignore corrupt storage */
      }
      if (!cancelled) rebuild()
    })()
    return () => {
      cancelled = true
      stopCamera()
      stopSpeaking()
    }
  }, [rebuild, stopCamera])

  return (
    <div className="min-h-screen bg-bg text-ink flex flex-col">
      {/* Header */}
      <header className="border-b border-white/10 bg-bg/90 backdrop-blur sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-5 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-accent font-display font-black text-lg tracking-wide">
              SignLang<em className="not-italic text-accent">.</em>
            </span>
            <span className="hidden sm:inline-block text-[10px] font-display font-bold uppercase tracking-[0.2em] text-faint border-l border-white/10 pl-3">
              Phase 1 · ASL Recognition
            </span>
          </div>
          <a
            href="https://github.com/Kalabduke/SignLang"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-display font-bold uppercase tracking-[0.18em] text-muted hover:text-accent transition-colors"
          >
            GitHub ↗
          </a>
        </div>
      </header>

      {/* Hero strip */}
      <section className="border-b border-white/10 bg-bg2">
        <div className="max-w-4xl mx-auto px-5 py-8">
          <p className="text-[11px] font-display font-bold uppercase tracking-[0.28em] text-accent mb-2">
            Phase 1 · Live
          </p>
          <h1 className="font-display font-black uppercase leading-[0.95] text-3xl sm:text-5xl">
            Sign <span className="text-transparent [-webkit-text-stroke:1.5px_var(--color-ink)]">→</span> Text
          </h1>
          <p className="mt-3 max-w-xl text-muted text-[14px] leading-relaxed">
            Train the alphabet, then sign in front of your camera. Everything runs on your device.
          </p>
        </div>
      </section>

      {/* Mode switch */}
      <div className="max-w-4xl mx-auto w-full px-5 mt-6">
        <div className="inline-flex border border-white/10">
          {(
            [
              ['recognize', 'Sign → Text'],
              ['teach', 'Text → Sign'],
            ] as [Mode, string][]
          ).map(([m, label]) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`px-5 py-2.5 text-[11px] font-display font-bold uppercase tracking-[0.2em] transition-colors ${
                mode === m ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <main className="max-w-4xl mx-auto w-full px-5 py-8 flex-1">
        {mode === 'teach' ? (
          <section className="border border-white/10">
            <div className="p-6 border-b border-white/10">
              <h2 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
                Text → Sign
              </h2>
              <p className="text-muted text-[13px] mt-1">
                Dictionary, sign player and finger-spelling land in Phase 2.
              </p>
            </div>
            <div className="p-6 aspect-video bg-bg2 flex items-center justify-center">
              <p className="text-faint font-display text-[11px] font-bold uppercase tracking-[0.3em]">
                Sign player — coming in Phase 2
              </p>
            </div>
          </section>
        ) : (
          <div className="space-y-6">
            {/* Camera card */}
            <section className="border border-white/10">
              <div className="p-5 border-b border-white/10 flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <h2 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
                    Camera
                  </h2>
                  <p className="text-muted text-[12px] mt-0.5">
                    {modelLoading
                      ? 'Loading hand-tracking model…'
                      : cameraOn
                        ? 'Live · 21-point hand tracking active'
                        : 'Camera off'}
                  </p>
                </div>
                <div className="flex gap-3">
                  {!cameraOn ? (
                    <button
                      onClick={startCamera}
                      disabled={modelLoading}
                      className="px-4 py-2 bg-accent text-accent-ink text-[11px] font-display font-bold uppercase tracking-[0.2em] disabled:opacity-40 transition-opacity"
                    >
                      {modelLoading ? 'Loading…' : 'Enable camera'}
                    </button>
                  ) : (
                    <button
                      onClick={stopCamera}
                      className="px-4 py-2 border border-white/10 text-[11px] font-display font-bold uppercase tracking-[0.2em] text-muted hover:text-ink hover:border-accent transition-colors"
                    >
                      Stop camera
                    </button>
                  )}
                </div>
              </div>
              <div className="relative bg-bg3">
                {cameraError && (
                  <div className="p-6 text-sm text-[#ff9a8a] border-b border-white/10">{cameraError}</div>
                )}
                <div className={`relative aspect-video ${cameraOn ? 'block' : 'hidden'}`}>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="absolute inset-0 w-full h-full object-cover scale-x-[-1]"
                  />
                  <canvas
                    ref={canvasRef}
                    className="absolute inset-0 w-full h-full object-cover scale-x-[-1] pointer-events-none"
                  />
                </div>
                {!cameraOn && !cameraError && (
                  <div className="aspect-video flex items-center justify-center">
                    <p className="text-faint font-display text-[11px] font-bold uppercase tracking-[0.3em]">
                      Enable the camera to start signing
                    </p>
                  </div>
                )}
              </div>
            </section>

            {/* Train / Recognize tabs */}
            <div className="inline-flex border border-white/10">
              {(
                [
                  ['train', '1 · Train'],
                  ['recognize', '2 · Recognize'],
                ] as [Tab, string][]
              ).map(([t, label]) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`px-5 py-2.5 text-[11px] font-display font-bold uppercase tracking-[0.2em] transition-colors ${
                    tab === t ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'train' ? (
              <section className="border border-white/10">
                <div className="p-5 border-b border-white/10 flex items-center justify-between gap-4 flex-wrap">
                  <div>
                    <h3 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
                      Train the alphabet
                    </h3>
                    {modelInfo ? (
                      <p className="text-[11px] text-accent mt-1">
                        Pre-trained model loaded — {modelInfo.letters} letters · {modelInfo.samples} samples
                        from video datasets. Add your own on top.
                      </p>
                    ) : (
                      <p className="text-muted text-[12px] mt-0.5">
                        No pre-trained model — record letters manually to build one.
                      </p>
                    )}
                    <p className="text-muted text-[12px] mt-0.5">
                      {samplesTotal} samples active.
                    </p>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <button
                      onClick={exportSamples}
                      className="px-3 py-1.5 border border-white/10 text-[10px] font-display font-bold uppercase tracking-[0.18em] text-muted hover:text-ink hover:border-accent transition-colors"
                    >
                      Export
                    </button>
                    <label className="px-3 py-1.5 border border-white/10 text-[10px] font-display font-bold uppercase tracking-[0.18em] text-muted hover:text-ink hover:border-accent transition-colors cursor-pointer">
                      Import
                      <input
                        type="file"
                        accept="application/json"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) importSamples(f)
                          e.target.value = ''
                        }}
                      />
                    </label>
                    <button
                      onClick={clearAll}
                      className="px-3 py-1.5 border border-white/10 text-[10px] font-display font-bold uppercase tracking-[0.18em] text-muted hover:text-[#ff9a8a] hover:border-[#ff9a8a] transition-colors"
                    >
                      Clear all
                    </button>
                  </div>
                </div>

                {/* Letter grid */}
                <div className="p-5 border-b border-white/10">
                  <div className="grid grid-cols-6 sm:grid-cols-13 gap-1.5">
                    {ALPHABET.map((letter) => {
                      const active = letter === selectedLetter
                      const count = counts[letter] ?? 0
                      return (
                        <button
                          key={letter}
                          onClick={() => setSelectedLetter(letter)}
                          className={`relative aspect-square border font-display font-extrabold text-lg transition-colors ${
                            active
                              ? 'bg-accent text-accent-ink border-accent'
                              : 'text-muted border-white/10 hover:border-accent hover:text-ink'
                          }`}
                        >
                          {letter}
                          <span
                            className={`absolute bottom-1 right-1.5 text-[9px] font-bold ${
                              active ? 'text-accent-ink/60' : 'text-faint'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="mt-4 flex gap-3 flex-wrap">
                    <button
                      onClick={recordSample}
                      disabled={!cameraOn}
                      className="px-5 py-2.5 bg-accent text-accent-ink text-[11px] font-display font-bold uppercase tracking-[0.2em] disabled:opacity-40 transition-opacity"
                    >
                      Record “{selectedLetter}” sample
                    </button>
                    <button
                      onClick={clearLetter}
                      className="px-4 py-2.5 border border-white/10 text-[11px] font-display font-bold uppercase tracking-[0.2em] text-muted hover:text-ink hover:border-accent transition-colors"
                    >
                      Clear “{selectedLetter}”
                    </button>
                  </div>
                </div>

                {/* Sample summary */}
                <div className="p-5">
                  <p className="text-[10px] font-display font-bold uppercase tracking-[0.24em] text-faint mb-3">
                    Sample count per letter
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {ALPHABET.map((l) => {
                      const c = counts[l] ?? 0
                      if (c === 0) return null
                      return (
                        <span key={l} className="border border-white/10 px-2.5 py-1 text-[11px] font-display font-bold">
                          {l} <span className="text-accent">{c}</span>
                        </span>
                      )
                    })}
                    {samplesTotal === 0 && (
                      <p className="text-faint text-[12px]">No samples yet — record some above.</p>
                    )}
                  </div>
                </div>
              </section>
            ) : (
              <section className="border border-white/10">
                <div className="p-5 border-b border-white/10">
                  <h3 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
                    Live recognition
                  </h3>
                  <p className="text-muted text-[12px] mt-0.5">
                    Hold a sign still for a moment.{' '}
                    {modelInfo
                      ? `Recognizing ${modelInfo.letters} pre-trained letters.`
                      : samplesTotal === 0 && 'Train letters first!'}
                  </p>
                  <p className="text-[11px] mt-1">
                    {tracing ? (
                      <span className="text-accent">✍️ Tracing a motion letter…</span>
                    ) : jzReady ? (
                      <span className="text-faint">A–Y static · J/Z by tracing in the air</span>
                    ) : (
                      <span className="text-faint">J/Z templates not loaded</span>
                    )}
                  </p>
                </div>

                {/* Top-3 predictions */}
                <div className="p-5 border-b border-white/10">
                  <div className="space-y-2.5">
                    {predictions.length === 0 && (
                      <p className="text-faint text-[13px]">
                        {samplesTotal === 0
                          ? 'No trained letters — go to the Train tab and record samples.'
                          : 'Show a trained sign to the camera…'}
                      </p>
                    )}
                    {modelInfo && (
                      <p className="text-[10px] font-display font-bold uppercase tracking-[0.2em] text-faint border-t border-white/10 pt-3 mt-3">
                        Model · {modelInfo.letters} letters · {modelInfo.samples} samples · KNN k=5
                        {jzReady ? ' · + J/Z motion' : ''}
                      </p>
                    )}
                    {predictions.map((p) => (
                      <div key={p.label} className="flex items-center gap-3">
                        <span className="w-8 font-display font-extrabold text-lg text-center">
                          {p.label}
                        </span>
                        <div className="flex-1 h-4 border border-white/10 bg-bg2">
                          <div
                            className="h-full bg-accent transition-[width] duration-100"
                            style={{ width: `${Math.round(p.confidence * 100)}%` }}
                          />
                        </div>
                        <span className="w-12 text-right text-[11px] font-display font-bold text-faint">
                          {Math.round(p.confidence * 100)}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Sentence */}
                <div className="p-5">
                  <label className="block text-[10px] font-display font-bold uppercase tracking-[0.24em] text-faint mb-2">
                    Recognized sentence
                  </label>
                  <div className="min-h-16 border border-white/10 px-4 py-3 text-xl text-ink break-words">
                    {sentence || <span className="text-faint text-sm">Sign to build a word…</span>}
                  </div>

                  {/* Word suggestions — complete the word being spelled */}
                  {wordSuggestions.length > 0 && (
                    <div className="mt-3">
                      <p className="text-[10px] font-display font-bold uppercase tracking-[0.24em] text-faint mb-2">
                        Finish “{currentToken}” with
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {wordSuggestions.map((w) => (
                          <button
                            key={w}
                            onClick={() => completeWord(w)}
                            className="px-3 py-1.5 border border-accent/40 text-[12px] font-display font-bold text-accent hover:bg-accent hover:text-accent-ink transition-colors"
                          >
                            {w}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-4 flex gap-3 flex-wrap">
                    <button
                      onClick={speakSentence}
                      disabled={!sentence}
                      className="px-4 py-2 bg-accent text-accent-ink text-[11px] font-display font-bold uppercase tracking-[0.2em] disabled:opacity-40 transition-opacity"
                    >
                      Speak
                    </button>
                    <button
                      onClick={addSpace}
                      disabled={!sentence}
                      className="px-4 py-2 border border-white/10 text-[11px] font-display font-bold uppercase tracking-[0.2em] text-muted hover:text-ink hover:border-accent transition-colors"
                    >
                      ␣ Space
                    </button>
                    <button
                      onClick={backspace}
                      className="px-4 py-2 border border-white/10 text-[11px] font-display font-bold uppercase tracking-[0.2em] text-muted hover:text-ink hover:border-accent transition-colors"
                    >
                      ⌫ Backspace
                    </button>
                    <button
                      onClick={clearSentence}
                      className="px-4 py-2 border border-white/10 text-[11px] font-display font-bold uppercase tracking-[0.2em] text-muted hover:text-ink hover:border-accent transition-colors"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-white/10">
        <div className="max-w-4xl mx-auto px-5 py-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[10px] font-display font-bold uppercase tracking-[0.22em] text-faint">
            © {new Date().getFullYear()} SignLang · On-device · Private
          </p>
          <p className="text-[10px] font-display font-bold uppercase tracking-[0.22em] text-faint">
            MediaPipe HandLandmarker · KNN · Web Speech
          </p>
        </div>
      </footer>
    </div>
  )
}

/** Draw one hand's skeleton + joints onto the overlay canvas. */
function drawHand(ctx: CanvasRenderingContext2D, landmarks: Landmark[], w: number, h: number): void {
  const pts = landmarks.map((lm) => ({ x: lm.x * w, y: lm.y * h }))
  ctx.strokeStyle = 'rgba(154, 219, 255, 0.85)'
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (const [a, b] of HAND_CONNECTIONS) {
    const pa = pts[a]
    const pb = pts[b]
    if (!pa || !pb) continue
    ctx.moveTo(pa.x, pa.y)
    ctx.lineTo(pb.x, pb.y)
  }
  ctx.stroke()
  for (const p of pts) {
    ctx.fillStyle = '#9ADBFF'
    ctx.beginPath()
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2)
    ctx.fill()
  }
}

export default App
