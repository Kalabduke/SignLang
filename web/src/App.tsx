import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const INDEX_URL = `${import.meta.env.BASE_URL ?? '/'}signs/index.json`
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

/** How to form each letter — teaching hints shown under the alphabet grid. */
const LETTER_TIPS: Record<string, string> = {
  A: 'Make a fist with your thumb resting along the side of your fingers.',
  B: 'Hand flat, fingers together and pointing up; thumb folded across your palm.',
  C: 'Curve your hand like you are holding a cup.',
  D: 'Index finger straight up; thumb and other fingers touch at the tips.',
  E: 'Fingertips and thumb touch; hand relaxed and angled.',
  F: 'Thumb and index finger form a circle; other three fingers point up.',
  G: 'Index and thumb point forward; other fingers curl in.',
  H: 'Index and middle fingers flat and together, pointing sideways.',
  I: 'Pinky finger up; other fingers folded over the palm.',
  J: 'Pinky finger traces a J shape in the air.',
  K: 'Index and middle fingers up in a V; thumb between them.',
  L: 'Index up, thumb out to the side — an L shape.',
  M: 'Three fingers folded over the thumb, pointing down.',
  N: 'Two fingers folded over the thumb, pointing down.',
  O: 'All fingers touch the thumb, forming a circle.',
  P: 'Index forward, thumb down — like a K tilted over.',
  Q: 'Index and thumb point down, like a G aiming at the floor.',
  R: 'Index and middle fingers crossed; others curled.',
  S: 'Make a fist with your thumb crossing over the fingers.',
  T: 'Thumb tucked between index and middle fingers.',
  U: 'Index and middle fingers straight up, together.',
  V: 'Index and middle fingers straight up, spread apart.',
  W: 'Index, middle and ring fingers up, spread apart.',
  X: 'Index finger bent like a hook; other fingers curled.',
  Y: 'Thumb and pinky out; other fingers curled.',
  Z: 'Index finger draws a Z in the air.',
}

type WordEntry = { src: string; cat: string }
type SignsIndex = {
  words: Record<string, WordEntry>
  letters: Record<string, string>
  categories: Record<string, string[]>
}
type SeqItem = { kind: 'word' | 'letter'; label: string; src: string }

function App() {
  const [index, setIndex] = useState<SignsIndex | null>(null)
  const [input, setInput] = useState('')
  const [seq, setSeq] = useState<SeqItem[]>([])
  const [cur, setCur] = useState(0)
  const [paused, setPaused] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [selectedLetter, setSelectedLetter] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [activeCat, setActiveCat] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  // Load the signs index (word videos + letter clips + categories).
  useEffect(() => {
    fetch(INDEX_URL)
      .then((r) => r.json())
      .then(setIndex)
      .catch(() => {})
  }, [])

  /** Build a playback sequence from text: known words → videos, else fingerspell. */
  const translate = useCallback(
    (text: string) => {
      const items: SeqItem[] = []
      for (const raw of text.trim().toLowerCase().split(/\s+/)) {
        const word = raw.replace(/[^a-z]/g, '')
        if (!word) continue
        const entry = index?.words[word]
        if (entry) {
          items.push({ kind: 'word', label: word, src: entry.src })
        } else {
          for (const ch of word) {
            const src = index?.letters[ch]
            if (src) items.push({ kind: 'letter', label: ch.toUpperCase(), src })
          }
        }
      }
      setSeq(items)
      setCur(0)
      setPaused(false)
    },
    [index],
  )

  // Keep playback rate + play/pause in sync with the current item.
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.playbackRate = speed
    if (paused) v.pause()
    else v.play().catch(() => {})
  }, [cur, seq, paused, speed])

  // Letter items are IMAGES — no onEnded event. Auto-advance finger-spelled
  // letters on a timer instead (slower at low speed = easier to copy).
  const current = seq[cur]
  useEffect(() => {
    if (!current || current.kind !== 'letter' || seq.length <= 1 || paused) return
    const t = window.setTimeout(() => {
      if (cur < seq.length - 1) setCur((c) => c + 1)
    }, 1800 / speed)
    return () => window.clearTimeout(t)
  }, [current, cur, seq.length, paused, speed])

  const onEnded = useCallback(() => {
    // Advance through multi-item sequences; single items loop for practice.
    if (seq.length > 1 && cur < seq.length - 1) setCur((c) => c + 1)
  }, [cur, seq.length])

  // Dictionary filter: category chips + search.
  const catWords = useMemo(() => {
    if (!index) return []
    if (activeCat) return index.categories[activeCat] ?? []
    return Object.keys(index.words).sort()
  }, [index, activeCat])

  const filteredWords = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return catWords
    return catWords.filter((w) => w.includes(q))
  }, [catWords, search])

  const cats = useMemo(() => (index ? Object.keys(index.categories) : []), [index])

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
              Text → Sign · Learn ASL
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

      {/* Hero */}
      <section className="border-b border-white/10 bg-bg2">
        <div className="max-w-4xl mx-auto px-5 py-10">
          <p className="text-[11px] font-display font-bold uppercase tracking-[0.28em] text-accent mb-2">
            Learn · Practice · Master
          </p>
          <h1 className="font-display font-black uppercase leading-[0.95] text-3xl sm:text-5xl">
            Text <span className="text-transparent [-webkit-text-stroke:1.5px_var(--color-ink)]">→</span> Sign
          </h1>
          <p className="mt-3 max-w-xl text-muted text-[14px] leading-relaxed">
            Type a word and watch the sign. Real ASL video clips — the alphabet,
            everyday words, and finger-spelling when a sign is missing. Everything runs on your device.
          </p>
        </div>
      </section>

      <main className="max-w-4xl mx-auto w-full px-5 py-8 flex-1 space-y-8">
        {/* ---------- Translate panel ---------- */}
        <section className="border border-white/10">
          <div className="p-5 border-b border-white/10">
            <h2 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
              Translate
            </h2>
            <p className="text-muted text-[12px] mt-0.5">
              Type a word or phrase — the sign plays in the box below. Unknown words are finger-spelled.
            </p>
          </div>

          <div className="p-5 border-b border-white/10">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                translate(input)
              }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="e.g. hello, family, thank you…"
                className="flex-1 bg-bg3 border border-white/10 px-4 py-3 text-[15px] text-ink placeholder:text-faint outline-none focus:border-accent transition-colors"
              />
              <button
                type="submit"
                disabled={!input.trim() || !index}
                className="px-6 py-3 bg-accent text-accent-ink text-[11px] font-display font-bold uppercase tracking-[0.2em] disabled:opacity-40 transition-opacity"
              >
                Show sign
              </button>
            </form>
          </div>

          {/* The sign display box */}
          <div className="relative bg-bg3">
            {seq.length === 0 ? (
              <div className="aspect-video flex items-center justify-center flex-col gap-2">
                <p className="text-faint font-display text-[11px] font-bold uppercase tracking-[0.3em]">
                  {index ? 'Type a word to see its sign' : 'Loading sign library…'}
                </p>
              </div>
            ) : (
              <div className="relative aspect-video bg-black/60">
                {current.kind === 'letter' ? (
                  <img
                    key={`${cur}-${current.src}`}
                    src={current.src}
                    alt={`Sign for the letter ${current.label}`}
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-contain"
                  />
                ) : (
                  <video
                    key={`${cur}-${current.src}`}
                    ref={videoRef}
                    src={current.src}
                    autoPlay
                    muted
                    loop={seq.length === 1}
                    onEnded={onEnded}
                    controls
                    playsInline
                    className="absolute inset-0 w-full h-full object-contain"
                  />
                )}
                {/* Sequence label */}
                <div className="absolute top-3 left-3 bg-bg/80 backdrop-blur px-3 py-1.5 border border-white/10">
                  <span className="font-display font-extrabold uppercase tracking-[0.12em] text-[11px]">
                    {current.label}
                  </span>
                  {current.kind === 'letter' && (
                    <span className="text-faint text-[10px] font-display uppercase tracking-[0.16em] ml-2">
                      letter
                    </span>
                  )}
                </div>
                {seq.length > 1 && (
                  <div className="absolute top-3 right-3 bg-bg/80 backdrop-blur px-3 py-1.5 border border-white/10 text-[10px] font-display font-bold uppercase tracking-[0.2em] text-muted">
                    {cur + 1} / {seq.length}
                  </div>
                )}
              </div>
            )}

            {/* Playback controls */}
            {seq.length > 0 && (
              <div className="p-4 border-t border-white/10 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex gap-2">
                  <button
                    onClick={() => setPaused((p) => !p)}
                    className="px-3 py-1.5 bg-accent text-accent-ink text-[10px] font-display font-bold uppercase tracking-[0.18em]"
                  >
                    {paused ? 'Play' : 'Pause'}
                  </button>
                  {seq.length === 1 && current.kind === 'letter' && (
                    <span className="self-center text-[9px] font-display font-bold uppercase tracking-[0.18em] text-faint">
                      Still image
                    </span>
                  )}
                  <button
                    onClick={() => setCur(0)}
                    disabled={cur === 0}
                    className="px-3 py-1.5 border border-white/10 text-[10px] font-display font-bold uppercase tracking-[0.18em] text-muted hover:text-ink disabled:opacity-30 transition-colors"
                  >
                    ↺ Replay
                  </button>
                  {seq.length > 1 && (
                    <>
                      <button
                        onClick={() => setCur((c) => Math.max(0, c - 1))}
                        disabled={cur === 0}
                        className="px-3 py-1.5 border border-white/10 text-[10px] font-display font-bold uppercase tracking-[0.18em] text-muted hover:text-ink disabled:opacity-30 transition-colors"
                      >
                        ‹ Prev
                      </button>
                      <button
                        onClick={() => setCur((c) => Math.min(seq.length - 1, c + 1))}
                        disabled={cur === seq.length - 1}
                        className="px-3 py-1.5 border border-white/10 text-[10px] font-display font-bold uppercase tracking-[0.18em] text-muted hover:text-ink disabled:opacity-30 transition-colors"
                      >
                        Next ›
                      </button>
                    </>
                  )}
                </div>
                {/* Learning speed */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[9px] font-display font-bold uppercase tracking-[0.2em] text-faint mr-1">
                    Speed
                  </span>
                  {[0.5, 0.75, 1].map((s) => (
                    <button
                      key={s}
                      onClick={() => setSpeed(s)}
                      className={`px-2.5 py-1.5 text-[10px] font-display font-bold border transition-colors ${
                        speed === s
                          ? 'bg-accent text-accent-ink border-accent'
                          : 'border-white/10 text-muted hover:text-ink'
                      }`}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ---------- Alphabet ---------- */}
        <section className="border border-white/10">
          <div className="p-5 border-b border-white/10">
            <h2 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
              The Alphabet · A–Z
            </h2>
            <p className="text-muted text-[12px] mt-0.5">
              Tap a letter to watch the handshape and read how to form it.
            </p>
          </div>
          <div className="p-5">
            <div className="grid grid-cols-6 sm:grid-cols-13 gap-1.5">
              {ALPHABET.map((letter) => {
                const active = selectedLetter === letter
                return (
                  <button
                    key={letter}
                    onClick={() => {
                      setSelectedLetter(letter)
                      translate(letter.toLowerCase())
                    }}
                    className={`relative aspect-square border font-display font-extrabold text-lg transition-colors ${
                      active
                        ? 'bg-accent text-accent-ink border-accent'
                        : 'text-muted border-white/10 hover:border-accent hover:text-ink'
                    }`}
                  >
                    {letter}
                  </button>
                )
              })}
            </div>
            {selectedLetter && (
              <div className="mt-4 border border-white/10 bg-bg2 p-4">
                <p className="font-display font-extrabold uppercase tracking-[0.12em] text-accent text-sm">
                  Letter {selectedLetter}
                </p>
                <p className="text-muted text-[13px] mt-1 leading-relaxed">
                  {LETTER_TIPS[selectedLetter]}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* ---------- Word dictionary ---------- */}
        <section className="border border-white/10">
          <div className="p-5 border-b border-white/10 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
                Word Dictionary
              </h2>
              <p className="text-muted text-[12px] mt-0.5">
                {index ? `${Object.keys(index.words).length} signs · tap a word to play it` : 'Loading…'}
              </p>
            </div>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search words…"
              className="bg-bg3 border border-white/10 px-3 py-2 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent transition-colors w-48 sm:w-56"
            />
          </div>

          {/* Category chips */}
          <div className="px-5 pt-4 flex flex-wrap gap-2">
            <button
              onClick={() => setActiveCat(null)}
              className={`px-3 py-1.5 text-[10px] font-display font-bold uppercase tracking-[0.16em] border transition-colors ${
                activeCat === null
                  ? 'bg-accent text-accent-ink border-accent'
                  : 'border-white/10 text-muted hover:text-ink'
              }`}
            >
              All
            </button>
            {cats.map((c) => (
              <button
                key={c}
                onClick={() => setActiveCat(c)}
                className={`px-3 py-1.5 text-[10px] font-display font-bold uppercase tracking-[0.16em] border transition-colors ${
                  activeCat === c
                    ? 'bg-accent text-accent-ink border-accent'
                    : 'border-white/10 text-muted hover:text-ink'
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="p-5">
            {filteredWords.length === 0 ? (
              <p className="text-faint text-[12px]">No matching signs — try a different word.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2">
                {filteredWords.map((w) => (
                  <button
                    key={w}
                    onClick={() => {
                      setInput(w)
                      translate(w)
                      window.scrollTo({ top: 0, behavior: 'smooth' })
                    }}
                    className="border border-white/10 px-3 py-3 text-left font-display font-bold text-[13px] text-muted hover:text-ink hover:border-accent transition-colors"
                  >
                    {w}
                    <span className="block text-[9px] font-display font-bold uppercase tracking-[0.16em] text-faint mt-0.5">
                      {index?.words[w]?.cat ?? ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/10">
        <div className="max-w-4xl mx-auto px-5 py-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[10px] font-display font-bold uppercase tracking-[0.22em] text-faint">
            © {new Date().getFullYear()} SignLang · Learn ASL · On-device
          </p>
          <p className="text-[10px] font-display font-bold uppercase tracking-[0.22em] text-faint">
            {index ? `${Object.keys(index.words).length} word signs · 26 letters` : 'Loading signs…'}
          </p>
        </div>
      </footer>
    </div>
  )
}

export default App
