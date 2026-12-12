# Syllable

**Captions in time with the script you already wrote.**

Drop a recording and the words you said. Syllable finds where you were speaking, lays your
script over that speaking time word by word, checks every caption against the readability limits
broadcasters publish, repairs what it can, and hands back an `.srt`. No account, no API key, no
model, and no upload — the audio is decoded and measured in the page.

Built for the **Silicon Valley Buildathon** (Devpost), December 2026.

- **Try it:** https://jin010511.github.io/Syllable/
- **Source:** this repository (MIT)

## Why this exists

Every captioning tool on the market tries to *hear* your words and guess what you said. If you
read from a script — a course video, a product demo, a podcast intro, a lecture — that is
backwards. You already know the text exactly; what you do not have is the timing.

So the text comes from your script and the timing comes from the audio. That split is the whole
idea: names and numbers cannot come back mangled, because nothing is being transcribed, and the
timing does not have to be perfect to the phoneme, because it only has to land on the right word.

## What it does

1. **Speech map.** 20 ms frames, RMS in dBFS, 10 ms hop. The noise floor is the 20th percentile
   of the file. A frame enters speech 38% of the way from that floor to the file's loud level and
   leaves at 20%, so a breath inside a word does not split it. Segments under 90 ms are dropped,
   pauses under 140 ms are bridged, and each edge is padded 35 ms.
2. **Sentences over speaking time.** Pauses are removed from the clock. Each sentence gets a
   share of the remaining time in proportion to its syllables (Hangul blocks, vowel groups for
   Latin, digits read as numbers), and each word inside a sentence is placed the same way.
3. **Snap to the pause.** Sentence edges are re-placed onto real pauses with a small dynamic
   program: cheapest set of pauses in order, squared error against the syllable-proportional
   position. People do not speak every sentence at the same rate, and this is what absorbs that.
4. **Readability.** Two lines, a character budget per line, a reading-speed ceiling, 0.85 s
   minimum on screen, 5 s maximum, 83 ms of air between captions. The repair pass re-wraps at a
   word boundary, borrows time from the pause beside a caption, splits one that sits too long and
   merges two that touch. It never rewrites a word, and when a caption cannot be fixed without
   cutting text it says so instead of hiding it.
5. **Check an existing file.** Paste an `.srt` or `.vtt` and the same checks and repairs run on
   it — including on the mess an automatic transcriber leaves behind.

The page also plays the result back with the spoken word lit up, so you can see the timing before
you export it.

## What was measured

`tools/evaluate.py` builds clips whose word boundaries are known by construction, runs the real
engine files over them, and compares. Reproduce with `python3 tools/evaluate.py`.

| Measurement | Result |
| --- | --- |
| Speech segments found exactly | 12 of 12 takes |
| Speech-edge error (known onsets/offsets) | median 45 ms, p90 49 ms |
| Word-timing error | median **32 ms**, p90 64 ms over 330 words |
| Sentence-edge error, pause-snapped | **44 ms** |
| Sentence-edge error, proportional only | 588 ms |
| Reading-speed problems, fast speaker | 33 → **3** across 35 captions |

The last two rows are the reason the snapping step exists: on the same audio, placing each
sentence edge by syllable share alone leaves it 0.6 s off; letting the edges move onto pauses
brings that to 44 ms.

On the sample take that ships with the page (32 s, one real speaker), the tool finds 11 speech
segments, builds 7 captions, and every one of them passes the checks on the first pass —
`python3 tools/check_sample.py` prints that run. The messy auto-transcript in the demo, by
contrast, arrives with 12 problems and leaves the repair pass with none.

## Honest limits

- It needs the recording and the script to be the same words. It is not a transcriber.
- A script read much faster than the readability limit cannot be fixed by timing alone; the tool
  reports those captions rather than covering for them.
- Detection is energy-based. Music under a voice, or a room noisier than the voice, will move the
  edges; the noise floor adapts, but it is not a learned model.
- Digit-heavy text is timed by a rough rule (each digit counts as a beat), so "2026" is placed
  slightly long or short depending on how it was read.
- Korean and Latin scripts are supported. The Korean limits (20 characters per line, 15 cps) are
  the Netflix Korean style guide figures; the Latin ones follow the BBC's 42-character guidance.

## Run it

```bash
# no build step: any static server works
python3 -m http.server 8000    # then open http://localhost:8000

# tests (54 of them, no browser needed — the engine files run under QuickJS)
python3 -m pytest tests/ -q

# the measurement table in the page
python3 tools/evaluate.py
python3 tools/check_sample.py

# one-file build for hosting
python3 tools/build_static.py  # writes docs/index.html
```

## Layout

```
index.html            the page
styles.css
src/vad.js            frame energy, noise floor, hysteresis -> speech segments
src/align.js          syllables -> sentences -> words on the clock -> cues
src/rules.js          readability checks and the repair pass
src/srt.js            .srt / .vtt in and out
src/app.js            the page wiring
data/sample.js        the sample take's script
data/messy-sample.js  an auto-transcript to check, for the demo
tools/evaluate.py     measured accuracy, writes data/measurement.js
tools/check_sample.py runs the engine over the shipped sample
tools/build_static.py one-file build
tests/                54 tests: engine behaviour, static page checks
```

## Credits

- Sample recording: *LibriVox — Everett Copy of the Gettysburg Address*, read by Michael Scherer
  (Americanaphonic), public domain, via Wikimedia Commons. Trimmed to 32 s, faded, nothing else.
- Readability limits: BBC subtitle guidelines (line length), Netflix timed-text style guide
  (reading speed, minimum duration, Korean line length).
- Everything else — code, page, tests — written for this project. No third-party JavaScript.

MIT licensed. See LICENSE.
