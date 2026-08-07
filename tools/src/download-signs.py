#!/usr/bin/env python3
"""
Download ASL sign media for the SignLang teaching app.

Words  -> video clips from WLASL manifest (direct mp4 URLs) + predictable
          hosts (aslbricks.org, startasl S3), compressed to small web clips.
Letters -> video clips (21 from WLASL letter glosses already on disk, 5 more
          from yt-dlp captures) OR images, compressed into public/signs/letters/.

Output:
  web/public/signs/words/{slug}.mp4      (word videos, h264, ~480px, no audio)
  web/public/signs/letters/{letter}.mp4  (letter videos)
  web/public/signs/index.json            (word -> file map + letter map + tips)
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
WEB_PUBLIC = os.path.join(ROOT, "web", "public")
WORDS_DIR = os.path.join(WEB_PUBLIC, "signs", "words")
LETTERS_DIR = os.path.join(WEB_PUBLIC, "signs", "letters")
MANIFEST = "/tmp/wlasl/start_kit/WLASL_v0.3.json"
TMP = "/tmp/signlang_dl"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

os.makedirs(WORDS_DIR, exist_ok=True)
os.makedirs(LETTERS_DIR, exist_ok=True)
os.makedirs(TMP, exist_ok=True)

# Curated teaching word list — high-value, common, likely to exist in WLASL.
WORDS = [
    # greetings & social
    "hello", "thank", "please", "sorry", "yes", "no", "goodbye", "please", "welcome",
    # family
    "mother", "father", "brother", "sister", "baby", "family", "friend", "love",
    # food & drink
    "eat", "drink", "water", "food", "apple", "bread", "milk", "coffee", "tea",
    # verbs
    "go", "come", "see", "want", "like", "help", "learn", "teach", "play", "work",
    "run", "walk", "stop", "start", "read", "write", "give", "take", "make", "do",
    "sleep", "wake", "sit", "stand", "listen", "speak", "look", "call",
    # colors
    "red", "blue", "green", "yellow", "black", "white", "orange", "purple", "pink",
    # numbers
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    # time
    "today", "tomorrow", "yesterday", "morning", "night", "day", "week", "year", "time", "now",
    # objects & places
    "book", "car", "house", "phone", "computer", "school", "home", "dog", "cat",
    "bird", "money", "door", "window", "chair", "table", "music", "movie",
    # questions
    "what", "where", "who", "why", "how", "when",
    # adjectives
    "good", "bad", "big", "small", "happy", "sad", "hot", "cold", "new", "old", "beautiful", "fast",
]


def fetch(url, dest, timeout=25):
    """Download a URL to dest with a browser UA. Returns True on success (non-trivial size)."""
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Referer": "https://www.signingsavvy.com/",
    })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = r.read()
        if len(data) > 20000:
            with open(dest, "wb") as f:
                f.write(data)
            return True
    except Exception as e:
        pass
    return False


def compress(src, dest, max_sec=None):
    """Re-encode to small h264 mp4 (max 480px, no audio). Returns True on success."""
    vf = "scale='min(480,iw)':-2"
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", src, "-vf", vf,
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "30",
           "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", dest]
    if max_sec:
        cmd = ["ffmpeg", "-y", "-v", "error", "-i", src, "-t", str(max_sec),
               "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "30",
               "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", dest]
    try:
        subprocess.run(cmd, check=True, capture_output=True, timeout=120)
        return os.path.getsize(dest) > 5000
    except Exception:
        return False


def duration(path):
    try:
        out = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                              "format=duration", "-of", "default=nw=1:nk=1", path],
                             capture_output=True, text=True, timeout=15)
        return float(out.stdout.strip())
    except Exception:
        return 0.0


def load_manifest():
    if not os.path.exists(MANIFEST):
        print("!! WLASL manifest missing:", MANIFEST)
        return {}
    with open(MANIFEST) as f:
        entries = json.load(f)
    return {e["gloss"].lower(): e for e in entries}


def url_candidates(word, entry):
    """Ordered candidate URLs for a word. Prefer working hosts."""
    urls = []
    if entry:
        for inst in entry.get("instances", []):
            u = inst.get("url", "")
            if not u:
                continue
            if any(h in u for h in (
                    "aslbricks.org", "files.startasl.com", "s3-us-west-1",
                    "signstock.blob.core.windows.net", "aslsignbank.haskins.yale.edu",
                    "www.aslsearch.com", "media.asldeafined.com")):
                urls.append(u)
    # predictable patterns last
    urls.append(f"http://aslbricks.org/New/ASL-Videos/{word}.mp4")
    urls.append(f"https://s3-us-west-1.amazonaws.com/files.startasl.com/asldictionary/{word}.mp4")
    # de-dup
    seen, out = set(), []
    for u in urls:
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


def main():
    manifest = load_manifest()
    results = {}

    # ---------- words ----------
    print(f"Downloading {len(WORDS)} words…")
    for i, word in enumerate(WORDS, 1):
        slug = re.sub(r"[^a-z0-9]+", "-", word.lower()).strip("-")
        dest = os.path.join(WORDS_DIR, f"{slug}.mp4")
        if os.path.exists(dest) and os.path.getsize(dest) > 5000:
            results[word] = f"signs/words/{slug}.mp4"
            continue
        raw = os.path.join(TMP, f"raw_{slug}.mp4")
        entry = manifest.get(word)
        ok = False
        for u in url_candidates(word, entry):
            if fetch(u, raw):
                ok = True
                break
        if not ok:
            print(f"  [{i}/{len(WORDS)}] {word}: DOWNLOAD FAILED")
            continue
        # trim long videos to first 6s (word signs are short)
        d = duration(raw)
        max_sec = min(6, max(2, int(d))) if d > 6 else None
        if compress(raw, dest, max_sec):
            print(f"  [{i}/{len(WORDS)}] {word}: ok ({os.path.getsize(dest)//1024}KB)")
            results[word] = f"signs/words/{slug}.mp4"
        else:
            print(f"  [{i}/{len(WORDS)}] {word}: COMPRESS FAILED")

    # ---------- letters ----------
    # Use existing WLASL letter clips on disk (a,b,d..w) + yt-dlp clips (c,l,x,y,z)
    letter_sources = {}
    vids = os.path.join(ROOT, "tools", "data", "videos")
    for L in "abcdefghijklmnopqrstuvwxyz":
        # existing WLASL letter video
        p = os.path.join(vids, f"wlasl_{L}.mp4")
        if os.path.exists(p):
            letter_sources[L] = p
        else:
            for cand in (f"/tmp/let_{L}.mp4", f"/tmp/letter_{L}.mp4"):
                if os.path.exists(cand):
                    letter_sources[L] = cand
                    break
    print(f"\nLetter sources found: {len(letter_sources)}/26")
    for L, src in sorted(letter_sources.items()):
        dest = os.path.join(LETTERS_DIR, f"{L}.mp4")
        if os.path.exists(dest) and os.path.getsize(dest) > 5000:
            continue
        d = duration(src)
        # letters are brief — trim to first 4s (except c which had a 70s tutorial)
        max_sec = min(4, max(2, int(d))) if d > 4 else None
        if compress(src, dest, max_sec):
            print(f"  letter {L}: ok ({os.path.getsize(dest)//1024}KB, {duration(dest):.1f}s)")
        else:
            print(f"  letter {L}: FAILED")

    # ---------- index.json ----------
    letters = {}
    for L in "abcdefghijklmnopqrstuvwxyz":
        f = os.path.join(LETTERS_DIR, f"{L}.mp4")
        if os.path.exists(f):
            letters[L] = f"signs/letters/{L}.mp4"
    index = {"words": results, "letters": letters}
    with open(os.path.join(WEB_PUBLIC, "signs", "index.json"), "w") as f:
        json.dump(index, f, indent=1)
    print(f"\nDONE: {len(results)} words, {len(letters)} letters")
    print(f"words dir size: {sum(os.path.getsize(os.path.join(WORDS_DIR,x)) for x in os.listdir(WORDS_DIR))//1024//1024}MB")


if __name__ == "__main__":
    main()
