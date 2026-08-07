# SignLang — Documentation

**Status:** Phase 1 complete — **teaching-only Text → Sign guide** is live on the web app. The app was pivoted from a two-way translator to a pure **learning guide** (2026-08-07): no camera, no recognition — you type a word and watch a real ASL signer perform it.
**Stack:** React + TypeScript + Vite + Tailwind v4 (web) · Netlify (hosting) · 100% free.

---

## 1. What SignLang is

SignLang is a **guide to learn sign language**. Type any word or phrase and it shows you **how to sign it** with real video clips of actual signers — then lets you slow it down, replay it, and drill the alphabet letter by letter. Everything runs on-device, free forever.

It ships as a **React web app (PWA)** live at **signlang1.netlify.app**. It starts with **American Sign Language (ASL)** because open datasets are plentiful, then adds **Ethiopian Sign Language (EthSL)** — the locally valuable piece no off-the-shelf tool supports.

---

## 2. Core features (all live)

### Translate box
- Type a word or phrase → press **Show sign** → the sign plays in the display box
- Known words play their **real ASL video**; multi-word phrases play word-by-word with Prev/Next
- **Finger-spelling fallback** — unknown words are automatically spelled letter-by-letter, showing each letter's handshape **image** in turn (auto-advances on a timer)
- Playback controls: Play/Pause, Replay, Prev/Next, and **learning speed 0.5× / 0.75× / 1×**

### Alphabet grid (A–Z)
- Tap any letter → watches the handshape clip and reads **how to form it** (26 teaching tips, e.g. "D: Index finger straight up; thumb and other fingers touch at the tips")

### Word dictionary
- **117 common words** with real sign videos, searchable
- **10 teaching categories**: greetings, family, food, actions, colors, numbers, time, places, questions, describing

### Media library
- Words: real ASL clips from the **WLASL v0.3** dataset (direct MP4s) + aslbricks.org / startasl.com — compressed to h264 480px, ~3MB total
- Letters: **still images** of the handshape for A–Z — all 26 handshapes cropped from the iStock ASL alphabet vector poster (2048×2048, asset 1306688274), tight-cropped per hand cell onto a 512×384 (4:3) white-background canvas. R/S/T use per-cell cuts just above the baked-in iStock watermark text band so they show the full hand + arm like every other letter (watermark and corner badge fully excluded)
- `web/public/signs/index.json` maps every word/letter to its clip + category

---

## 3. Data pipeline (`tools/`)

- `tools/src/download-signs.py` — reads the WLASL manifest, downloads word videos from working hosts, compresses with ffmpeg, builds `signs/index.json`
- `tools/src/extract-letter-images.ts` — (legacy) picked the sharpest MediaPipe-detected hand frame per letter clip; superseded by the iStock poster crop pipeline
- Letter clips are cut from the Jack Hartmann alphabet video by linear segment mapping
- Re-running the downloader adds more words (WLASL has 2,000 glosses, 672 of which match our common-word list)

---

## 4. Removed with the pivot (legacy, in git history)

- Sign → Text camera recognition (MediaPipe HandLandmarker, KNN classifier, J/Z trajectory matcher)
- In-app training (record samples, export/import)
- Model assets (`model/alphabet.json`, `model/jz-templates.json`, `models/`, `wasm/`)
- `words/common.json` (superseded by `signs/index.json`)

---

## 5. Roadmap

- **More words** — expand beyond 117 (WLASL gives us ~672 common-word matches)
- **Quiz mode** — the app signs, you guess the word
- **Amharic / EthSL content** — the differentiator
- **Animated hand avatar** for words without a video
