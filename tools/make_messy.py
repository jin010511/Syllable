"""Build the messy demo caption file from the sample take.

The page's "load a messy auto-transcript" button is meant to show what an
automatic transcriber hands back: one long line per breath, captions that touch,
a single caption held for ten seconds. Rather than invent such a file, this
script produces it from the same recording the sample uses — the words and their
times come out of the engine, then they are re-cut the careless way. The repair
pass should be able to give back roughly the captions the engine would have made
itself, which is the point the button makes.

    python3 tools/make_messy.py
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np
import quickjs

ROOT = Path(__file__).resolve().parents[1]
FILES = ["src/vad.js", "src/align.js", "src/rules.js", "src/srt.js"]
SR = 16000
WORDS_PER_CUE = 12


def main() -> int:
    bundle = "\n".join((ROOT / name).read_text(encoding="utf-8") + "\n" for name in FILES)
    ctx = quickjs.Context()
    ctx.eval("var window = {};" + (ROOT / "data" / "sample.js").read_text(encoding="utf-8"))
    ctx.eval(bundle)

    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(ROOT / "assets" / "sample-clip.mp3"),
         "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
        check=True, capture_output=True).stdout
    data = np.frombuffer(raw, dtype="<f4").astype(np.float32)
    ints = np.round(np.clip(data, -1, 1) * 32767).astype(np.int16)
    ctx.eval("var RAW = new Int16Array(%s);" % json.dumps(ints.tolist(), separators=(",", ":")))
    ctx.eval("var CLIP = new Float32Array(RAW.length); for (var i = 0; i < RAW.length; i++) CLIP[i] = RAW[i] / 32768;")

    out = json.loads(ctx.eval("""JSON.stringify((function () {
        var V = SyllableVAD.detect(CLIP, %d, {});
        var res = SyllableAlign.alignWords(window.SAMPLE.script, V.segments,
            {maxChars: 42, maxLines: 2, cpsLimit: 20, fileSec: %f});
        return {words: res.words, duration: %f};
    })())""" % (SR, len(data) / SR, len(data) / SR)))

    words = out["words"]
    cue_start = 0.0
    blocks = []
    for start in range(0, len(words), WORDS_PER_CUE):
        chunk = words[start:start + WORDS_PER_CUE]
        end = chunk[-1]["end"] if start + WORDS_PER_CUE < len(words) else words[-1]["end"]
        blocks.append({
            "start": cue_start,
            "end": end,
            "text": " ".join(w["text"] for w in chunk),
        })
        cue_start = end  # the transcriber left no air at all

    lines = []
    for i, block in enumerate(blocks, start=1):
        lines.append(str(i))
        lines.append("%s --> %s" % (stamp(block["start"]), stamp(block["end"])))
        lines.append(block["text"])
        lines.append("")

    body = "\n".join(lines)
    header = (
        "/* A caption file of the kind an automatic transcriber hands back, made from the\n"
        " * sample take by tools/make_messy.py: one long line per breath, captions that\n"
        " * touch each other, single captions held for ten seconds. Nothing here is\n"
        " * invented — it is the same words the sample recording speaks, cut carelessly. */\n"
        "window.MESSY_SRT = "
    )
    (ROOT / "data" / "messy-sample.js").write_text(header + json.dumps(body, ensure_ascii=False) + ";\n", encoding="utf-8")

    # Report what the checker makes of it.
    ctx.eval("var MESSY = %s;" % json.dumps(body))
    result = json.loads(ctx.eval("""JSON.stringify((function () {
        var o = {maxChars: 42, maxLines: 2, cpsLimit: 20, minCueSec: 0.85, maxCueSec: 5.0,
                 minGapSec: 0.083, fileSec: %f};
        var cues = SyllableSRT.parse(MESSY);
        var before = SyllableRules.analyze(cues, o);
        var fix = SyllableRules.autofix(cues, o);
        return {cues: cues.length, before: before.stats.hard, after: fix.after.stats.hard, afterCodes: fix.after.issues.map(function (i) { return i.code; }),
                changes: fix.changes.length, codes: before.issues.map(function (i) { return i.code; })};
    })())""" % (len(data) / SR)))
    print(f"wrote data/messy-sample.js — {result['cues']} careless captions")
    print(f"checks: {result['before']} problems -> {result['after']} after repair "
          f"({result['changes']} edits)")
    from collections import Counter
    print("before:", dict(Counter(result["codes"])))
    print("after: ", dict(Counter(result.get("afterCodes", []))))
    return 0


def stamp(sec: float) -> str:
    ms = int(round(sec * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


if __name__ == "__main__":
    raise SystemExit(main())
