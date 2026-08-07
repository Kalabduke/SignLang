import { useState } from 'react'

type Mode = 'recognize' | 'teach'

function App() {
  const [mode, setMode] = useState<Mode>('recognize')
  const [sentence, setSentence] = useState('')
  const [typedText, setTypedText] = useState('')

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
              ASL → EthSL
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
      <section className="border-b border-white/10">
        <div className="max-w-4xl mx-auto px-5 py-16 sm:py-20">
          <p className="text-[11px] font-display font-bold uppercase tracking-[0.28em] text-accent mb-4">
            Phase 0 · Scaffold
          </p>
          <h1 className="font-display font-black uppercase leading-[0.95] text-4xl sm:text-6xl">
            Sign language,<br />
            <span className="text-transparent [-webkit-text-stroke:1.5px_var(--color-ink)]">
              translated <em className="not-italic [-webkit-text-stroke:0] text-accent">both ways.</em>
            </span>
          </h1>
          <p className="mt-6 max-w-xl text-muted text-[15px] leading-relaxed">
            SignLang reads signs from your camera and speaks them back, then flips it:
            type any word and watch how to sign it. Entirely on-device, private, free.
          </p>
        </div>
      </section>

      {/* Mode switch */}
      <div className="max-w-4xl mx-auto w-full px-5 mt-8">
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
                mode === m
                  ? 'bg-accent text-accent-ink'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Mode panels */}
      <main className="max-w-4xl mx-auto w-full px-5 py-10 flex-1">
        {mode === 'recognize' ? (
          <section className="border border-white/10">
            <div className="p-6 border-b border-white/10">
              <h2 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
                Camera → Text
              </h2>
              <p className="text-muted text-[13px] mt-1">
                Hand tracking + recognition lands in Phase 1.
              </p>
            </div>
            <div className="aspect-video bg-bg2 flex items-center justify-center border-b border-white/10">
              <p className="text-faint font-display text-[11px] font-bold uppercase tracking-[0.3em]">
                Camera preview — coming in Phase 1
              </p>
            </div>
            <div className="p-6">
              <label className="block text-[10px] font-display font-bold uppercase tracking-[0.24em] text-faint mb-2">
                Recognized sentence
              </label>
              <div className="min-h-14 border border-white/10 px-4 py-3 text-lg text-ink">
                {sentence || <span className="text-faint text-sm">Sign a letter to begin…</span>}
              </div>
              <div className="mt-4 flex gap-3">
                <button
                  onClick={() => setSentence('')}
                  className="px-4 py-2 border border-white/10 text-[11px] font-display font-bold uppercase tracking-[0.2em] text-muted hover:text-ink hover:border-accent transition-colors"
                >
                  Clear
                </button>
                <button
                  disabled={!sentence}
                  className="px-4 py-2 bg-accent text-accent-ink text-[11px] font-display font-bold uppercase tracking-[0.2em] disabled:opacity-40 transition-opacity"
                >
                  Speak
                </button>
              </div>
            </div>
          </section>
        ) : (
          <section className="border border-white/10">
            <div className="p-6 border-b border-white/10">
              <h2 className="font-display font-extrabold uppercase tracking-[0.12em] text-sm">
                Text → Sign
              </h2>
              <p className="text-muted text-[13px] mt-1">
                Dictionary, sign player and finger-spelling land in Phase 2.
              </p>
            </div>
            <div className="p-6">
              <label className="block text-[10px] font-display font-bold uppercase tracking-[0.24em] text-faint mb-2">
                Type a word or sentence
              </label>
              <input
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                placeholder="e.g. thank you"
                className="w-full bg-transparent border-b border-white/10 px-2 py-3 text-lg text-ink outline-none placeholder:text-faint focus:border-accent transition-colors"
              />
              <div className="mt-6 aspect-video bg-bg2 flex items-center justify-center border border-white/10">
                <p className="text-faint font-display text-[11px] font-bold uppercase tracking-[0.3em]">
                  Sign player — coming in Phase 2
                </p>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-white/10">
        <div className="max-w-4xl mx-auto px-5 py-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[10px] font-display font-bold uppercase tracking-[0.22em] text-faint">
            © {new Date().getFullYear()} SignLang · On-device · Private
          </p>
          <p className="text-[10px] font-display font-bold uppercase tracking-[0.22em] text-faint">
            React web · Flutter mobile · MediaPipe
          </p>
        </div>
      </footer>
    </div>
  )
}

export default App
