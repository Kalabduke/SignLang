# SignLang — Documentation

**Status:** Phase 1 complete — **full A–Z recognition** is live on the web app: 24 static letters via a pre-trained KNN model (94.4% holdout) plus **J and Z as motion letters** (trace them in the air), with **word building** from spelled letters (auto-suggestions + space).
**Stack:** React + TypeScript (web) · Flutter (mobile) · MediaPipe HandLandmarker · on-device ML, 100% free.
**Data pipeline:** `tools/` — batch landmark extraction (headless Chromium) + KNN trainer + Kaggle converter.

---

## 1. What SignLang is

SignLang is a **two-way sign language translator** that works entirely on your device:

1. **Sign → Text** — point your camera at a hand, the app reads the gesture with MediaPipe hand tracking and translates it into text, then speaks it aloud. Real time, private (video never leaves the device), free forever.
2. **Text → Sign** — type any word or sentence and SignLang shows you **how to sign it** — playing a recorded sign, looping it slowly, and finger-spelling words it doesn't know. This is the teaching mode: anyone can learn to sign.

It ships as a **React web app (PWA)** and a **Flutter mobile app** (Android/iOS). It starts with **American Sign Language (ASL)** because open datasets are plentiful, then adds **Ethiopian Sign Language (EthSL)** — the locally valuable piece no off-the-shelf tool supports.

---

## 2. Core features

### Sign → Text (recognition)
- **Live recognition** — camera → 21-point hand skeleton → classified letter/word in real time
- **Top-3 predictions** with confidence bars, so you can see what the app is "thinking"
- **All 26 letters** — A–Y (static) plus **J and Z by tracing them in the air** (fingertip-path templates)
- **Sentence building** — letters accumulate into a sentence; spell a word and **suggestion chips** complete it (tap to finish the word + space); Space / Backspace / Clear controls
- **Speech output** — hear the sentence read aloud
- **Skeleton overlay** — the hand-tracking dots are drawn over your camera view (great for learning and debugging)

### Text → Sign (teaching)
- **Dictionary search** — look up any word (English first, Amharic later)
- **Sign player** — watch the sign, loop it, slow it down
- **Finger-spelling fallback** — unknown words are spelled letter by letter automatically
- **Learn/quiz mode** — the app signs, you guess; or it shows a word and you sign it

### Training
- **Pre-trained alphabet out of the box** — the web app auto-loads `model/alphabet.json` (24 letters, ~2,300 samples, KNN k=5) built from 3 video sources: Jack Hartmann's alphabet song, a 13-minute Learn How to Sign tutorial, and WLASL letter clips (3 signers total)
- **Teach the app your signs** — record a few samples of any sign in-browser; manual samples layer on top of the shipped model and persist to localStorage
- **Export/import** your trained samples as JSON — share custom signs with friends
- **Retrain with more data** — `tools/` pipeline re-generates the model from videos or the Kaggle ASL Fingerspelling landmark dataset (letter subset, hundreds of signers; needs a free Kaggle API key)

---

## 3. How it works (plain English)

**Recognition path:** every camera frame is processed locally by MediaPipe, which finds the hand and returns 21 landmark points (knuckles, fingertips, wrist) in 3D. Those points are normalized — centered on the wrist and scaled to hand size — so recognition works at any distance. A lightweight KNN classifier maps the static letter shapes (A–Y). **J and Z are different**: the fingertip path is tracked over time and matched against reference trajectory templates, so you literally trace the letter in the air. The app only commits a letter after several matching frames in a row (or a completed trace), so it doesn't flicker between similar signs.

**Teaching path:** you type text; the app tokenizes it into words, looks each word up in the shared sign dictionary (`signs.json`), and plays the matching sign. Missing words are finger-spelled letter by letter.

**Why it's free:** all inference runs on your device. No ML server, no API keys, no usage limits, no cold starts — just a static site and a mobile app.

**How the model was trained:** the `tools/` pipeline dumps video frames with ffmpeg, runs the same MediaPipe HandLandmarker the app uses inside headless Chromium (CPU/WASM-SIMD — Node's native GL path is ~40× slower and was abandoned), normalizes each hand to the shared 63-float contract, merges per-letter samples across sources, and trains a KNN classifier with a stratified holdout accuracy report. Run it anytime with `cd tools && tsx src/train.ts` after adding data.

---

## 4. Supported languages (roadmap)

| Language | Phase | Content |
|---|---|---|
| **ASL** | 1–3 | 26-letter alphabet, numbers 0–9, common words, dynamic signs |
| **Ethiopian Sign Language** | 4 | Amharic sign alphabet + everyday words, EN/Amharic bilingual UI |

EthSL is the differentiator: no commercial library ships it. We'll build the custom classifier from public research datasets (Mendeley Amharic sign datasets, community repos, and the 2025 skeleton-based ESL study) plus locally recorded samples.

---

## 5. Project structure

```
SignLang/
├── SIGNLANG_MASTER.json   ← master plan (features, phases, checklist)
├── docs/
│   ├── ARCHITECTURE.md    ← technical architecture (this is where engineers look)
│   └── DOCUMENTATION.md   ← this user-facing doc
├── web/                   ← React + Vite + TS app (deploy: Netlify)
├── mobile/                ← Flutter app (Android/iOS)
├── shared/                ← signs.json dictionary + normalization spec
└── training/              ← Python scripts: dataset prep, model training, export
```

---

## 6. Running it (once scaffolded)

**Web (dev):**
```bash
cd web
npm install
npm run dev        # http://localhost:5173
npm run build      # production build → dist/
```

**Flutter (dev):**
```bash
cd mobile
flutter pub get
flutter run        # on a connected device/emulator
```

**Deploy web:** push to GitHub → Netlify auto-builds the `web/` folder (`npm run build`, publish `dist`).

---

## 7. Privacy & permissions

- **Camera** — used only for live recognition; frames are processed locally and never uploaded.
- **Microphone** — never used. Speech output uses the device's built-in text-to-speech, not recording.
- **Notifications** — none required (no accounts in the MVP).
- Everything is fully local; optional Supabase accounts would be added later and only on user action.

---

## 8. Known limits (honest expectations)

- **Static vs. dynamic signs:** held letters (A–Y) are recognized well (~94% holdout). J and Z work by tracing their shape in the air. Other motion signs like "thank you" still need the Phase-3 dynamic-sign engine — until then they're taught via the dictionary, not recognized live.
- **Lighting:** recognition prefers decent lighting and a plain background.
- **Two-handed signs:** supported by MediaPipe (multi-hand), handled progressively from Phase 2.
- **Finger-spelling is slow but always works** — it's the guaranteed fallback, not a bug.

---

## 9. Roadmap

> **Phase 1 delivered with pre-trained model** (2026-08-07): 24 static letters (A–Y, minus motion signs J/Z), 94.4% holdout accuracy. Next accuracy boost: run `kaggle-subset.ts` (letter-only parquet from Kaggle's ASL Fingerspelling dataset) and retrain. J/Z need the dynamic-sign engine in Phase 3.

1. **Phase 0 — Foundation:** GitHub repo, Netlify site, React + Flutter scaffolds, shared contracts
2. **Phase 1 — ASL alphabet MVP (web):** live letter/number recognition + sentence + speech
3. **Phase 2 — Text → Sign teaching (web):** dictionary, sign player, finger-spelling, quiz
4. **Phase 3 — Words + dynamic signs:** offline-trained model, ONNX, DTW for motion signs
5. **Phase 4 — Ethiopian Sign Language:** EthSL dataset + classifier, Amharic UI
6. **Phase 5 — Flutter app:** feature parity on Android/iOS
7. **Phase 6 — Polish & ship:** offline PWA, optional accounts, app stores

---

*SignLang v0.1 planning docs — created 2026-08-07. Master plan: `SIGNLANG_MASTER.json`.*
