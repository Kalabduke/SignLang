# SignLang — Architecture

Teaching-only **Text → Sign** guide: type text, watch a real signer's video. React web app, ASL first, Ethiopian Sign Language next.

---

## 1. System Context

```
   Typed text ──► Tokenize words/letters
                       │
                       ▼
              signs/index.json (words + letters + categories)
                       │
        ┌──────────────┴──────────────┐
        ▼                             ▼
   Known word?                  Unknown word?
   → play word video            → finger-spell letter-by-letter
        │                             │
        └──────────┬──────────────────┘
                   ▼
        Video player (0.5×/0.75×/1× speed,
        play/pause, replay, prev/next)
                   │
                   ▼
              Learner watches & imitates
```

## 2. Components

| Piece | File | Role |
|---|---|---|
| App shell | `web/src/App.tsx` | Translate box, alphabet grid, dictionary, player |
| Sign index | `web/public/signs/index.json` | word→clip, letter→clip, categories |
| Word clips | `web/public/signs/words/*.mp4` | 117 real ASL word videos (h264 480px) |
| Letter extractor | `tools/src/extract-letter-images.ts` | picks best hand frame per letter clip → square PNG |
| Letter images | `web/public/signs/letters/*.png` | 26 handshape stills (512px, one signer) |
| Downloader | `tools/src/download-signs.py` | WLASL manifest → compressed clips → index |

## 3. Data flow

1. User types text → tokenized into words (letters as fallback)
2. Each token looks up `signs/index.json`
3. Known word → its video; unknown word → one letter clip per character
4. Clips play sequentially in the display box with learning-speed controls

## 4. Extending

- **More words:** add slugs to `tools/src/download-signs.py`'s word list, re-run — WLASL has 2,000 glosses
- **New language (EthSL):** add an `ethsl/` media tree + index; the app tokenizer is language-agnostic
