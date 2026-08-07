# SignLang — Architecture

Two-way sign language translator: **Sign → Text** (camera recognition) and **Text → Sign** (teaching). React web app + Flutter mobile app, sharing one dictionary and one landmark spec. ASL first, Ethiopian Sign Language next.

---

## 1. System Context

```
                    ┌────────────────────────────────────────────┐
                    │               SignLang                      │
                    │                                              │
   Camera ──────►   │  MediaPipe HandLandmarker                    │
   (getUserMedia)   │     21 3D landmarks / hand                   │
                    │            │                                 │
                    │            ▼                                 │
                    │  Normalize (wrist-center, hand-scale)        │
                    │            │                                 │
                    │            ▼                                 │
                    │  Classifier  (KNN / ONNX / DTW / sequence)   │
                    │            │                                 │
                    │            ▼                                 │
                    │  Text  ──►  Speech (Web Speech / flutter_tts)│
                    │                                              │
   Typed text ───►  │  Dictionary lookup (signs.json)              │
                    │      → Sign player (video/GIF/avatar)        │
                    │      → Finger-spell fallback                 │
                    └────────────────────────────────────────────┘
```

Everything runs **on-device** — no ML server, no API keys, video never leaves the device.

---

## 2. Platforms & Shared Contracts

| Layer | Web | Mobile |
|---|---|---|
| UI | React 18 + TS + Tailwind (Vite) | Flutter (Dart) |
| Vision | MediaPipe Tasks Vision (WASM/WebGL) | MediaPipe on-device (tflite) |
| Classifier runtime | onnxruntime-web / TF.js KNN | tflite_flutter |
| TTS | Web Speech API | flutter_tts |
| Hosting | Netlify (PWA) | APK / AAB → stores |

**Shared contracts (the glue that keeps both platforms identical):**

1. `signs.json` — the sign dictionary. Same file ships in `shared/` (web) and `assets/` (Flutter).
2. **Landmark normalization spec** — 21 landmarks × (x, y, z) = 63 floats, centered on the wrist and scaled by hand size, plus handedness. Both platforms must produce byte-identical feature vectors or models won't transfer.
3. **Model export targets** — a single offline-trained model exports to ONNX (web) and TFLite (mobile).

---

## 3. Sign → Text Pipeline (recognition direction)

```
Video frame
   │
   ▼
MediaPipe HandLandmarker (runs in a Web Worker on web, background isolate on Flutter)
   │  → 21 landmarks × 3 coords per detected hand
   ▼
Normalizer
   │  center on wrist landmark
   │  scale by max hand extent (translation + scale invariance)
   ▼
Feature vector (63–64 floats)
   │
   ├── Static signs ──► KNN / RandomForest / SVM (ONNX) ──► label + confidence
   └── Dynamic signs ─► sliding window → DTW template match / small sequence model
   ▼
Debounce + vote (e.g. N consecutive same predictions before committing a letter)
   │
   ▼
Sentence buffer (auto-space after words) → display → TTS
```

**Latency:** MediaPipe inference ~15–20ms/frame on-device; classifier adds <10ms. End-to-end well under 150ms — real-time.

**Voting rule:** commit a symbol only after `k` consecutive agreeing frames (e.g. k=5) with confidence > threshold — prevents flicker between similar letters.

---

## 4. Text → Sign Pipeline (teaching direction)

```
Typed text
   │
   ▼
Tokenizer → words (+ fallback: character-by-character finger-spelling)
   │
   ▼
Dictionary lookup in signs.json
   ├── found ──► Sign player: loop / slow-mo video (or animated hand avatar)
   └── missing ─► finger-spell each letter (player shows letter signs in sequence)
   ▼
Voice the word + show description text
```

**Dictionary schema** (per entry): `id`, `language` (`asl`|`ethsl`), `word`, `type` (`letter`|`number`|`word`|`phrase`), `handshape`, `media`, `description`, `category`.

**Finger-spelling is the guaranteed fallback** for any unknown word — the app always produces *some* sign output.

---

## 5. Layered Architecture

```
┌─────────────────────────────────────────────────────────────┐
│ Presentation    React components / Flutter widgets          │
│                 (camera view, skeleton overlay, player,     │
│                  sentence bar, learn/quiz UI)               │
├─────────────────────────────────────────────────────────────┤
│ Application     Use-cases: RecognizeSign, TeachSign,        │
│                 LearnMode, Speak, ManageDictionary          │
├─────────────────────────────────────────────────────────────┤
│ Domain          signs.json dictionary, tokenizer,           │
│                 prediction voting, normalization spec       │
├─────────────────────────────────────────────────────────────┤
│ Infrastructure  MediaPipe HandLandmarker, classifier        │
│                 runtime, TTS engine, camera, storage        │
└─────────────────────────────────────────────────────────────┘
```

**Dependency rule:** Domain knows nothing about React/Flutter or MediaPipe — it only sees feature vectors and dictionary entries. This is what makes the web and mobile apps interchangeable.

---

## 6. Training Paths

### A. In-app KNN (zero Python, MVP, Phase 1)
- User records N samples per sign in the browser.
- Samples = normalized landmark vectors.
- `@tensorflow-models/knn-classifier` or a tiny hand-rolled KNN.
- Instant, private, works offline. Export samples as JSON.

### B. Offline-trained model (Phase 3)
- Python: load ASL landmark datasets → normalize → train `RandomForestClassifier`/`SVM`.
- Export ONNX → `onnxruntime-web` on web; convert to TFLite for Flutter.
- Higher accuracy + smaller runtime cost than KNN for larger alphabets.

### C. Dynamic signs (Phase 3)
- Motion signs need temporal context: DTW against a template bank, or a small sequence model (1D CNN / tiny LSTM) over sliding windows of normalized landmarks.

---

## 7. Module Map (planned repo layout)

```
SignLang/
├── SIGNLANG_MASTER.json      ← master plan (this project's source of truth)
├── docs/
│   ├── ARCHITECTURE.md       ← this file
│   └── DOCUMENTATION.md      ← user-facing docs
├── web/                      ← React + Vite + TS app (Netlify)
│   ├── src/
│   │   ├── vision/           ← MediaPipe wrapper + worker
│   │   ├── classifier/       ← KNN / ONNX runner + voting
│   │   ├── dictionary/       ← signs.json loader + tokenizer
│   │   ├── speech/           ← Web Speech wrapper
│   │   └── components/       ← camera, player, learn UI
│   └── public/
├── mobile/                   ← Flutter app
│   ├── lib/
│   │   ├── vision/
│   │   ├── classifier/
│   │   ├── dictionary/
│   │   └── speech/
│   └── assets/signs.json
├── shared/                   ← signs.json + normalization spec + model export scripts
│   ├── signs.json
│   └── normalize.py
└── training/                 ← Python: dataset prep + model training + export
```

---

## 8. Deployment Topology

```
GitHub (SignLang repo)
   │  push to main
   ▼
Netlify ──► React PWA at signlang.netlify.app  (camera + all inference client-side)
   │
   ▼
GitHub Actions ──► Flutter build ──► APK artifact / Play Store
```

- No backend for MVP → nothing to scale, nothing to pay for.
- Optional later: Supabase for user accounts / synced user-trained models / Amharic dictionary server.

---

## 9. Data & Privacy

- **Video frames never leave the device.** Recognition is fully local.
- Dictionary (signs.json) is static content, shipped with the app.
- If Supabase is added later, only explicit user actions (saving a trained model, account) transmit data.

---

## 10. Roadmap Checkpoints

| Phase | Deliverable | Exit criteria |
|---|---|---|
| 0 | Repos + scaffolds + shared contracts | Both apps boot; signs.json loads |
| 1 | ASL alphabet Sign→Text (web) | 26 letters + 0–9 recognized live, sentence + TTS, deployed |
| 2 | Text→Sign teaching (web) | Dictionary search + player + finger-spell + quiz |
| 3 | Words + dynamic signs + ONNX | Word-level recognition, DTW sequences |
| 4 | Ethiopian Sign Language | EthSL alphabet + words, Amharic UI |
| 5 | Flutter app | Feature parity, APK built |
| 6 | PWA offline + optional Supabase + stores | Installable, store-ready |

---

## Phase 1 implementation notes (2026-08-07)

- **MediaPipe runtime:** HandLandmarker `float16` task served from `web/public/models/hand_landmarker.task`; WASM runtime copied to `web/public/wasm/` (same-origin, no CDN dependency).
- **Recognition loop:** main-thread `requestAnimationFrame` + `detectForVideo` (MediaPipe VIDEO mode requires a new frame timestamp each call — guarded by `video.currentTime` check).
- **KNN:** in-app `KnnClassifier` (inverse-distance voting, k=5) in `web/src/ml/knn.ts`; samples persisted to `localStorage` (`signlang-samples-v1`) and exportable/importable as JSON.
- **Normalization:** `normalizeLandmarks` → 63 floats centered on wrist + scaled by hand size (`web/src/vision/normalize.ts`).
- **Voting rule:** commit a letter only when ≥4 of the last 5 frames agree AND confidence ≥0.45 AND cooldown 900ms elapsed — prevents flicker between similar letters.
- **Camera:** video-only `getUserMedia` (no mic prompt), front-camera preview mirrored via CSS `scaleX(-1)`; skeleton overlay drawn on a matching mirrored `<canvas>`.
- **Speech:** Web Speech API wrapper in `web/src/speech/speech.ts`.
- **Deploy:** user connected the repo to Netlify → live at `signlang1.netlify.app`.
