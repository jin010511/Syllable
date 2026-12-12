"""Measure what the engine actually does.

Builds clips whose word boundaries are known by construction (see tests/synth.js),
runs the real engine files over them, and reports the error between what the tool
placed and the truth. Writes data/measurement.js so the page can show the numbers
it claims, and prints the same table.

Two sets are measured: ordinary speech, and a fast speaker whose captions break
the reading-speed limit, which is where the repair pass has something to do.

    python3 tools/evaluate.py
"""
from __future__ import annotations

import json
import random
import statistics
from pathlib import Path

import quickjs

ROOT = Path(__file__).resolve().parents[1]
FILES = ["src/vad.js", "src/align.js", "src/rules.js", "src/srt.js", "tests/synth.js"]
BUNDLE = "\n".join((ROOT / name).read_text(encoding="utf-8") + "\n" for name in FILES)

VOCAB = (
    "captions arrive when the speaker pauses and the tool keeps time "
    "a sentence is a breath and a half of ordinary speaking "
    "nobody reads four words in a fifth of a second "
    "the recording decides the rhythm the script decides the words "
    "this line sits on the screen just long enough "
    "people speak quickly and then slowly without noticing "
    "every caption begins where a syllable begins "
    "quiet rooms and loud rooms both work "
    "the pause is the best evidence of a sentence ending "
    "words carried across a break are hard to follow"
).split()

SR = 16000

PIPELINE = """
(function () {
  var V = SyllableVAD.detect(TAKE.samples, TAKE.sampleRate, {});
  var truth = [];
  TAKE.truth.forEach(function (w) {
    var last = truth[truth.length - 1];
    if (!last || last.sentence !== w.sentence) truth.push({sentence: w.sentence, start: w.start, end: w.end});
    else last.end = w.end;
  });
  var opts = {maxChars: 42, maxLines: 2, cpsLimit: 20, fileSec: TAKE.duration};
  var snapped = SyllableAlign.alignWords(SCRIPT, V.segments, Object.assign({snap: true}, opts));
  var plain = SyllableAlign.alignWords(SCRIPT, V.segments, Object.assign({snap: false}, opts));
  var fixed = SyllableRules.autofix(snapped.cues, opts);
  var vadErr = [];
  var matched = Math.min(V.segments.length, truth.length);
  for (var i = 0; i < matched; i++) {
    vadErr.push(Math.abs(V.segments[i].start - truth[i].start));
    vadErr.push(Math.abs(V.segments[i].end - truth[i].end));
  }
  var onset = [];
  for (var j = 0; j < Math.min(snapped.words.length, TAKE.truth.length); j++) {
    onset.push(Math.abs(snapped.words[j].start - TAKE.truth[j].start));
  }
  function sentenceError(res) {
    var errs = [];
    for (var s = 1; s < truth.length; s++) {
      for (var i = 0; i < res.words.length; i++) {
        if (res.words[i].sentence === s) { errs.push(Math.abs(res.words[i].start - truth[s].start)); break; }
      }
    }
    return errs;
  }
  return {
    duration: TAKE.duration,
    truthSegments: truth.length,
    foundSegments: V.segments.length,
    vadErr: vadErr,
    onset: onset,
    sentenceSnapped: sentenceError(snapped),
    sentencePlain: sentenceError(plain),
    cues: snapped.cues.length,
    beforeHard: fixed.before.stats.hard,
    afterHard: fixed.after.stats.hard,
    fixed: fixed.fixedHard
  };
})()
"""


def sentences_for(rng: random.Random):
    out = []
    index = 0
    for _ in range(rng.randint(3, 5)):
        length = rng.randint(5, 9)
        words = [VOCAB[(index + i) % len(VOCAB)] for i in range(length)]
        index += length
        words[-1] = words[-1] + "."
        out.append(words)
    return out


def run_set(ctx, count, syllable_range, seed_base):
    rows = []
    for clip in range(count):
        rng = random.Random(seed_base + clip)
        sentences = sentences_for(rng)
        script = " ".join(" ".join(s) for s in sentences)
        spec = {
            "sentences": sentences,
            "sampleRate": SR,
            "seed": 100 + clip,
            "noiseDb": rng.choice([-66, -62, -58, -54]),
            "db": rng.choice([-30, -26, -22, -18]),
            "perSyllable": round(rng.uniform(*syllable_range), 3),
            "wordGap": round(rng.uniform(0.03, 0.06), 3),
            "pause": round(rng.uniform(0.45, 0.8), 3),
            "speeds": [round(rng.uniform(0.8, 1.55), 2) for _ in sentences],
        }
        ctx.eval("var TAKE = SynthVoice.speakSentences(%s);" % json.dumps(spec))
        ctx.eval("var SCRIPT = %s;" % json.dumps(script))
        rows.append(json.loads(ctx.eval("JSON.stringify(%s)" % PIPELINE)))
    return rows


def flat(rows, key):
    out = []
    for row in rows:
        out.extend(row[key])
    return out


def pct(values, p):
    if not values:
        return 0.0
    values = sorted(values)
    return values[min(len(values) - 1, int(round(p * (len(values) - 1))))]


def main() -> int:
    ctx = quickjs.Context()
    ctx.eval(BUNDLE)

    ordinary = run_set(ctx, 12, (0.16, 0.23), 9000)
    fast = run_set(ctx, 8, (0.085, 0.105), 4000)

    vad = flat(ordinary, "vadErr")
    onset = flat(ordinary, "onset")
    snapped_err = flat(ordinary, "sentenceSnapped")
    plain_err = flat(ordinary, "sentencePlain")

    exact = sum(1 for r in ordinary if r["foundSegments"] == r["truthSegments"])
    summary = {
        "clips": len(ordinary),
        "seconds": round(sum(r["duration"] for r in ordinary), 1),
        "words": sum(len(r["onset"]) for r in ordinary),
        "segmentsExact": exact,
        "vadMedianMs": round(statistics.median(vad) * 1000),
        "vadP90Ms": round(pct(vad, 0.9) * 1000),
        "onsetMedianMs": round(statistics.median(onset) * 1000),
        "onsetP90Ms": round(pct(onset, 0.9) * 1000),
        "sentenceSnappedMs": round(statistics.mean(snapped_err) * 1000),
        "sentencePlainMs": round(statistics.mean(plain_err) * 1000),
        "cues": sum(r["cues"] for r in ordinary),
        "fastBefore": sum(r["beforeHard"] for r in fast),
        "fastAfter": sum(r["afterHard"] for r in fast),
        "fastCues": sum(r["cues"] for r in fast),
        "fastClips": len(fast),
    }

    print(f"ordinary speech: {summary['clips']} takes, {summary['seconds']} s, {summary['words']} words")
    print(f"  segments exact      {summary['segmentsExact']}/{summary['clips']}")
    print(f"  VAD edge error      median {summary['vadMedianMs']} ms, p90 {summary['vadP90Ms']} ms")
    print(f"  word onset error    median {summary['onsetMedianMs']} ms, p90 {summary['onsetP90Ms']} ms")
    print(f"  sentence edge       snapped {summary['sentenceSnappedMs']} ms vs plain {summary['sentencePlainMs']} ms")
    print(f"fast speaker: {summary['fastClips']} takes, {summary['fastCues']} captions")
    print(f"  reading-speed issues {summary['fastBefore']} -> {summary['fastAfter']}")

    cards = [
        {"value": f"{summary['onsetMedianMs']} ms", "label": "median word-timing error",
         "sub": f"{summary['words']} words over {summary['clips']} takes", "cls": "ok"},
        {"value": f"{summary['onsetP90Ms']} ms", "label": "90th-percentile error", "sub": "the worst tenth", "cls": ""},
        {"value": f"{summary['sentenceSnappedMs']} ms", "label": "sentence edge, pause-snapped",
         "sub": f"without snapping: {summary['sentencePlainMs']} ms", "cls": "ok"},
        {"value": f"{summary['vadMedianMs']} ms", "label": "speech-edge error",
         "sub": "against known onsets", "cls": ""},
        {"value": f"{summary['fastAfter']}", "label": "reading-speed problems left",
         "sub": f"from {summary['fastBefore']} in {summary['fastCues']} captions of fast speech", "cls": "ok"},
    ]

    out_dir = ROOT / "data"
    out_dir.mkdir(exist_ok=True)
    (out_dir / "measurement.js").write_text(
        "/* Generated by tools/evaluate.py — do not edit by hand. */\n"
        "window.MEASUREMENT = " + json.dumps(cards, ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8")
    (out_dir / "measurement.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print("wrote data/measurement.js")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
