"""Run the engine over the sample take that ships with the page.

Decodes assets/sample-clip.mp3 with ffmpeg, hands the samples to the same
JavaScript files the browser loads, and prints what the tool makes of it.

    python3 tools/check_sample.py
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import quickjs

ROOT = Path(__file__).resolve().parents[1]
FILES = ["src/vad.js", "src/align.js", "src/rules.js", "src/srt.js"]
SR = 16000


def samples() -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(ROOT / "assets" / "sample-clip.mp3"),
         "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
        check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype="<f4").astype(np.float32)


def main() -> int:
    bundle = "\n".join((ROOT / name).read_text(encoding="utf-8") + "\n" for name in FILES)
    script_js = (ROOT / "data" / "sample.js").read_text(encoding="utf-8")

    ctx = quickjs.Context()
    ctx.eval("var window = {};" + script_js.replace("window.SAMPLE", "window.SAMPLE") + "; var SCRIPT = window.SAMPLE.script;")
    ctx.eval(bundle)

    data = samples()
    ints = np.round(np.clip(data, -1, 1) * 32767).astype(np.int16)
    ctx.eval("var RAW = new Int16Array(%s);" % json.dumps(ints.tolist(), separators=(",", ":")))
    ctx.eval("var CLIP = new Float32Array(RAW.length); for (var i = 0; i < RAW.length; i++) CLIP[i] = RAW[i] / 32768;")

    out = json.loads(ctx.eval("""JSON.stringify((function () {
        var V = SyllableVAD.detect(CLIP, %d, {});
        var res = SyllableAlign.alignWords(SCRIPT, V.segments, {maxChars: 42, maxLines: 2, cpsLimit: 20, fileSec: %f});
        var before = SyllableRules.analyze(res.cues, {maxChars: 42, maxLines: 2, cpsLimit: 20, fileSec: %f});
        var fix = SyllableRules.autofix(res.cues, {maxChars: 42, maxLines: 2, cpsLimit: 20, fileSec: %f});
        return {
            duration: CLIP.length / %d,
            noiseDb: V.noiseDb,
            enterDb: V.enterDb,
            segments: V.segments,
            speechSec: V.speechSec,
            words: res.words.length,
            sentences: res.sentences,
            snapped: res.snapped,
            cues: res.cues.map(function (c, i) {
                return {i: i + 1, start: +c.start.toFixed(2), end: +c.end.toFixed(2), lines: c.lines,
                        cps: +(SyllableRules.cueText.length, SyllableRules.visibleLength(c.text) / Math.max(0.001, c.end - c.start)).toFixed(1)};
            }),
            before: {hard: before.stats.hard, soft: before.stats.soft, issues: before.issues.slice(0, 8)},
            after: {hard: fix.after.stats.hard, soft: fix.after.stats.soft, fixed: fix.fixedHard, changes: fix.changes.length},
            srt: SyllableSRT.format(res.cues)
        };
    })())""" % (SR, len(data) / SR, len(data) / SR, len(data) / SR, SR)))

    print(f"sample take: {out['duration']:.2f} s, noise floor {out['noiseDb']:.0f} dB, "
          f"entry threshold {out['enterDb']:.0f} dB")
    print(f"speech: {len(out['segments'])} segments, {out['speechSec']:.1f} s talking")
    for seg in out["segments"]:
        print(f"   {seg['start']:6.2f} - {seg['end']:6.2f}   ({seg['end'] - seg['start']:.2f} s)")
    print(f"script: {out['sentences']} sentences, {out['words']} words, {out['snapped']} edges snapped to a pause")
    print(f"captions: {len(out['cues'])}")
    for cue in out["cues"]:
        print(f"   {cue['start']:6.2f} - {cue['end']:6.2f}  {cue['cps']:5.1f} cps  {' / '.join(cue['lines'])}")
    print(f"checks: {out['before']['hard']} hard, {out['before']['soft']} soft -> "
          f"{out['after']['hard']} hard, {out['after']['soft']} soft after repair")
    (ROOT / "out").mkdir(exist_ok=True)
    (ROOT / "out" / "sample-run.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    (ROOT / "out" / "sample-run.srt").write_text(out["srt"], encoding="utf-8")
    print("wrote out/sample-run.json and out/sample-run.srt")
    return 0


if __name__ == "__main__":
    sys.exit(main())
