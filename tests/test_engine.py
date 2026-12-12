"""Engine tests for Syllable.

The engine is plain JavaScript that runs in the page, so the tests run the same
files through QuickJS (the JavaScript interpreter bundled with this Python)
instead of re-implementing the logic in Python. Nothing is mocked: these are the
scripts the browser loads.

    python3 -m pytest tests/test_engine.py -q
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest
import quickjs

ROOT = Path(__file__).resolve().parents[1]
FILES = ["src/vad.js", "src/align.js", "src/rules.js", "src/srt.js", "tests/synth.js"]
BUNDLE = "\n".join((ROOT / name).read_text(encoding="utf-8") + "\n" for name in FILES)

SR = 16000


@pytest.fixture(scope="module")
def ctx():
    machine = quickjs.Context()
    machine.eval(BUNDLE)
    return machine


def run(ctx, expr):
    return json.loads(ctx.eval("JSON.stringify(%s)" % expr))


def detect(ctx, spec):
    ctx.eval("var CLIP = SynthVoice.build(%s);" % json.dumps(spec))
    return run(ctx, "SyllableVAD.detect(CLIP, %d, {})" % spec.get("sampleRate", SR))


def clip(spec):
    return {
        "sampleRate": spec.get("sampleRate", SR),
        "duration": spec["duration"],
        "noiseDb": spec.get("noiseDb", -62),
        "seed": spec.get("seed", 11),
        "bursts": spec["bursts"],
    }


def speak(ctx, sentences, **opts):
    payload = {"sentences": sentences, "sampleRate": SR}
    payload.update(opts)
    ctx.eval("var TAKE = SynthVoice.speakSentences(%s);" % json.dumps(payload))
    return run(ctx, "{duration: TAKE.duration, truth: TAKE.truth}")


def align(ctx, script, segments, options=None):
    ctx.eval("var SEGS = %s;" % json.dumps(segments))
    opts = json.dumps(options or {})
    return run(ctx, "SyllableAlign.alignWords(%s, SEGS, %s)" % (json.dumps(script), opts))


def cues_from(pairs):
    return [{"start": a, "end": b, "text": t, "lines": [t]} for a, b, t in pairs]


# ---------------------------------------------------------------- speech map

def test_detects_one_utterance(ctx):
    out = detect(ctx, clip({"duration": 3.0, "bursts": [{"start": 1.0, "end": 1.8, "db": -24}]}))
    assert len(out["segments"]) == 1
    assert abs(out["segments"][0]["start"] - 1.0) <= 0.06
    assert abs(out["segments"][0]["end"] - 1.8) <= 0.06


def test_keeps_two_utterances_apart(ctx):
    out = detect(ctx, clip({"duration": 3.2, "bursts": [
        {"start": 0.5, "end": 1.2, "db": -24},
        {"start": 1.9, "end": 2.6, "db": -24},
    ]}))
    assert len(out["segments"]) == 2
    assert out["segments"][0]["end"] < out["segments"][1]["start"]
    assert out["segments"][1]["start"] - out["segments"][0]["end"] > 0.4


def test_ignores_a_click(ctx):
    out = detect(ctx, clip({"duration": 2.0, "bursts": [{"start": 0.6, "end": 0.63, "db": -20}]}))
    assert out["segments"] == []


def test_flat_noise_has_no_speech(ctx):
    out = detect(ctx, clip({"duration": 2.0, "bursts": []}))
    assert out["segments"] == []
    assert out.get("reason") == "no-contrast"


def test_bridges_a_gap_between_syllables(ctx):
    out = detect(ctx, clip({"duration": 2.5, "bursts": [
        {"start": 0.5, "end": 1.1, "db": -24},
        {"start": 1.16, "end": 1.9, "db": -24},
    ]}))
    assert len(out["segments"]) == 1


def test_quiet_speech_still_found(ctx):
    out = detect(ctx, clip({"duration": 2.5, "noiseDb": -64, "bursts": [{"start": 0.8, "end": 1.6, "db": -52}]}))
    assert len(out["segments"]) == 1
    assert abs(out["segments"][0]["start"] - 0.8) <= 0.08


def test_padding_never_leaves_the_file(ctx):
    out = detect(ctx, clip({"duration": 2.0, "bursts": [{"start": 0.0, "end": 0.9, "db": -24}]}))
    assert out["segments"][0]["start"] >= 0.0
    assert out["segments"][0]["end"] <= 2.0


def test_noise_floor_tracks_the_file(ctx):
    quiet = detect(ctx, clip({"duration": 2.2, "noiseDb": -70, "bursts": [{"start": 0.6, "end": 1.4, "db": -26}]}))
    loud = detect(ctx, clip({"duration": 2.2, "noiseDb": -50, "bursts": [{"start": 0.6, "end": 1.4, "db": -26}]}))
    assert quiet["noiseDb"] < loud["noiseDb"]
    assert quiet["enterDb"] < loud["enterDb"]


# ---------------------------------------------------------------- syllables

def test_syllables_korean(ctx):
    counts = run(ctx, """[
        SyllableAlign.syllables('안녕하세요'),
        SyllableAlign.syllables('드론이'),
        SyllableAlign.syllables('선물'),
        SyllableAlign.syllables('2026')
    ]""")
    assert counts[0] == 5
    assert counts[1] == 3
    assert counts[2] == 2
    assert 2 <= counts[3] <= 5


def test_syllables_latin(ctx):
    counts = run(ctx, """[
        SyllableAlign.syllables('captions'),
        SyllableAlign.syllables('Syllable'),
        SyllableAlign.syllables('a'),
        SyllableAlign.syllables('.')
    ]""")
    assert counts[0] == 2
    assert counts[1] == 3
    assert counts[2] == 1
    assert counts[3] >= 1


def test_visible_length_ignores_zero_width(ctx):
    assert run(ctx, "SyllableAlign.visibleLength('ab\\u200Bc')") == 3


def test_tokenize_splits_sentences(ctx):
    out = run(ctx, "SyllableAlign.tokenize('One. Two three. Four')")
    assert len(out) == 3
    assert [len(s["tokens"]) for s in out] == [1, 2, 1]
    assert out[0]["weight"] > 0


def test_tokenize_keeps_question_marks(ctx):
    out = run(ctx, "SyllableAlign.tokenize('어디 있나요? 여기 있습니다. 끝')")
    assert len(out) == 3


# ---------------------------------------------------------------- alignment

def test_words_never_run_backwards(ctx):
    truth = speak(ctx, [["Here", "is", "a", "line."], ["And", "another", "one."]])
    segments = detect(ctx, clip({"duration": truth["duration"], "bursts": [
        {"start": 0.35, "end": 1.35, "db": -24}, {"start": 1.9, "end": 2.85, "db": -24}]}))["segments"]
    out = align(ctx, "Here is a line. And another one.", segments)
    words = out["words"]
    assert len(words) == 7
    for a, b in zip(words, words[1:]):
        assert a["end"] <= b["start"] + 1e-6


def test_words_stay_inside_the_speech(ctx):
    segments = [{"start": 0.5, "end": 1.5}, {"start": 2.2, "end": 3.0}]
    out = align(ctx, "One two three. Four five six.", segments)
    for w in out["words"]:
        mid = (w["start"] + w["end"]) / 2
        assert any(s["start"] - 0.01 <= mid <= s["end"] + 0.01 for s in segments), w


def test_one_word_per_sentence_lands_in_its_own_segment(ctx):
    segments = [
        {"start": 0.50, "end": 0.90}, {"start": 1.30, "end": 1.75},
        {"start": 2.10, "end": 2.60}, {"start": 3.00, "end": 3.40},
    ]
    out = align(ctx, "Alpha. Bravo. Charlie. Delta.", segments)
    for word, seg in zip(out["words"], segments):
        assert abs(word["start"] - seg["start"]) < 0.25, (word, seg)


def test_sentence_boundary_lands_on_the_pause_across_a_slow_speaker(ctx):
    """The second sentence is spoken at half speed; only a pause-snap can find it."""
    truth = speak(ctx, [["Alpha", "bravo", "charlie."], ["Delta", "echo", "foxtrot."]], speeds=[1.0, 2.2])
    segments = [{"start": truth["truth"][0]["start"] - 0.05, "end": truth["truth"][2]["end"] + 0.05},
                {"start": truth["truth"][3]["start"] - 0.05, "end": truth["truth"][5]["end"] + 0.05}]
    script = "Alpha bravo charlie. Delta echo foxtrot."
    snapped = align(ctx, script, segments, {"snap": True})
    plain = align(ctx, script, segments, {"snap": False})
    truth_edge = truth["truth"][3]["start"]

    def error(out):
        word = [w for w in out["words"] if w["text"] == "Delta"][0]
        return abs(word["start"] - truth_edge)

    assert error(snapped) < error(plain)
    assert error(snapped) < 0.25


def test_word_timing_error_on_simulated_speech(ctx):
    sentences = [
        ["Captions", "should", "not", "steal", "attention", "from", "the", "speaker."],
        ["So", "the", "words", "arrive", "when", "they", "are", "spoken."],
        ["That", "is", "the", "whole", "idea", "behind", "this", "tool."],
    ]
    truth = speak(ctx, sentences)
    segments = [{"start": truth["truth"][0]["start"] - 0.05, "end": truth["truth"][7]["end"] + 0.05},
                {"start": truth["truth"][8]["start"] - 0.05, "end": truth["truth"][15]["end"] + 0.05},
                {"start": truth["truth"][16]["start"] - 0.05, "end": truth["truth"][23]["end"] + 0.05}]
    script = " ".join(" ".join(s) for s in sentences)
    out = align(ctx, script, segments)
    errors = []
    for predicted, real in zip(out["words"], truth["truth"]):
        errors.append(abs(predicted["start"] - real["start"]))
    errors.sort()
    median = errors[len(errors) // 2]
    p90 = errors[int(len(errors) * 0.9)]
    assert median < 0.09, errors
    assert p90 < 0.20, errors


def test_cues_respect_the_limits(ctx):
    script = (" ".join(["This is a reasonably long sentence written the way people talk,"] * 3) +
              " and then a short one. " +
              " ".join(["Another sentence that keeps going for a while so the tool has to split it up"] * 2))
    segments = [{"start": 0.2, "end": 8.0}]
    out = align(ctx, script, segments, {"maxChars": 42, "maxLines": 2})
    for cue in out["cues"]:
        assert len(cue["lines"]) <= 2
        for line in cue["lines"]:
            assert len(line) <= 42 or len(line.split()) == 1, line


def test_cues_do_not_overlap(ctx):
    segments = [{"start": 0.2, "end": 2.0}, {"start": 2.6, "end": 5.0}]
    out = align(ctx, "One two three four five six. Seven eight nine ten eleven twelve.", segments)
    cues = out["cues"]
    for a, b in zip(cues, cues[1:]):
        assert a["end"] <= b["start"] + 0.001


def test_cues_leave_the_standard_gap(ctx):
    """Continuous speech must still produce a two-frame gap between captions."""
    segments = [{"start": 0.2, "end": 12.0}]
    out = align(ctx, " ".join(["This is a long continuous sentence with no pause in it at all."] * 3), segments)
    cues = out["cues"]
    assert len(cues) > 2
    for a, b in zip(cues, cues[1:]):
        assert b["start"] - a["end"] >= 0.083 - 0.002, (a["end"], b["start"])


def test_korean_profile_wraps_short(ctx):
    script = ("오늘은 판촉물 주문을 도와드리는 기프트하다의 이야기를 해 볼까 합니다. "
              "선물을 고르는 일은 생각보다 오래 걸리고 어렵습니다. "
              "그래서 우리는 더 짧고 분명한 문장으로 안내를 적었습니다.")
    segments = [{"start": 0.2, "end": 12.0}]
    out = align(ctx, script, segments, {"maxChars": 20, "maxLines": 2})
    assert out["cues"]
    for cue in out["cues"]:
        assert len(cue["lines"]) <= 2
        for line in cue["lines"]:
            assert len(line) <= 20 or len(line.split()) == 1


# ---------------------------------------------------------------- rules

def test_flags_reading_speed(ctx):
    out = run(ctx, "SyllableRules.analyze(%s, %s)" % (
        json.dumps(cues_from([(0.0, 1.0, "This caption is far too long to read in one second flat")])),
        json.dumps({"cpsLimit": 20, "maxChars": 42})))
    codes = [i["code"] for i in out["issues"]]
    assert "cps" in codes


def test_flags_line_length(ctx):
    out = run(ctx, "SyllableRules.analyze(%s, %s)" % (
        json.dumps(cues_from([(0.0, 3.0, "x" * 60)])),
        json.dumps({"cpsLimit": 20, "maxChars": 42})))
    assert "line-length" in [i["code"] for i in out["issues"]]


def test_flags_short_duration(ctx):
    out = run(ctx, "SyllableRules.analyze(%s, %s)" % (
        json.dumps(cues_from([(0.0, 0.4, "Hi")])), json.dumps({"minCueSec": 0.85})))
    assert "short" in [i["code"] for i in out["issues"]]


def test_flags_a_touching_pair(ctx):
    out = run(ctx, "SyllableRules.analyze(%s, %s)" % (
        json.dumps(cues_from([(0.0, 2.0, "First one"), (1.9, 3.9, "Second one")])),
        json.dumps({"minGapSec": 0.083})))
    assert "overlap" in [i["code"] for i in out["issues"]]


def test_flags_weak_break_in_korean(ctx):
    cues = [{"start": 0.0, "end": 3.0, "lines": ["오늘 판촉물 주문은", "은 더 빠르게"], "text": "오늘 판촉물 주문은 은 더 빠르게"}]
    out = run(ctx, "SyllableRules.analyze(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 20})))
    assert "weak-break" in [i["code"] for i in out["issues"]]


def test_flags_a_stub_second_line(ctx):
    cues = [{"start": 0.0, "end": 3.0, "lines": ["This line is long enough", "ok"], "text": "This line is long enough ok"}]
    out = run(ctx, "SyllableRules.analyze(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 40})))
    assert "stub" in [i["code"] for i in out["issues"]]


def test_a_clean_cue_raises_nothing(ctx):
    cues = cues_from([(0.0, 2.2, "A clean caption sits here."), (2.5, 4.7, "And a second one follows.")])
    out = run(ctx, "SyllableRules.analyze(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 42, "cpsLimit": 20})))
    assert out["stats"]["hard"] == 0


def test_repair_clears_the_hard_issues(ctx):
    cues = cues_from([
        (0.0, 6.0, "A caption that sits on the screen far longer than it should and keeps going"),
        (6.2, 6.5, "Tiny"),
        (7.2, 12.9, "Another caption that also sits too long on the screen right here"),
        (13.0, 14.2, "An ordinary line."),
    ])
    out = run(ctx, "SyllableRules.autofix(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 42, "cpsLimit": 20})))
    assert out["before"]["stats"]["hard"] > 0
    assert out["after"]["stats"]["hard"] == 0, out["after"]["issues"]
    assert out["changes"]


def test_repair_reports_what_it_cannot_fix(ctx):
    """A caption with no pause to grow into is reported, not quietly rounded off."""
    cues = cues_from([
        (0.0, 0.5, "This line simply cannot be read in the time it is given"),
        (0.55, 0.95, "Next"),
    ])
    out = run(ctx, "SyllableRules.autofix(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 42, "cpsLimit": 20, "fileSec": 1.0})))
    assert out["after"]["stats"]["hard"] >= 1
    codes = [i["code"] for i in out["remaining"]]
    assert "cps" in codes


def test_repair_keeps_every_word(ctx):
    cues = cues_from([
        (0.0, 0.9, "One two three four five six seven eight nine ten eleven twelve"),
        (0.95, 2.0, "and a short tail"),
    ])
    out = run(ctx, "SyllableRules.autofix(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 42, "cpsLimit": 20})))
    before = " ".join(c["text"] for c in cues).split()
    after = []
    for cue in out["cues"]:
        after.extend(" ".join(cue["lines"]).split())
    assert before == after


def test_repair_keeps_cues_in_order(ctx):
    cues = cues_from([
        (0.0, 1.0, "First line that is a little too fast to read comfortably"),
        (1.0, 1.6, "Second"),
        (1.6, 2.2, "Third one here"),
    ])
    out = run(ctx, "SyllableRules.autofix(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 42, "cpsLimit": 20})))
    rows = out["cues"]
    for a, b in zip(rows, rows[1:]):
        assert a["start"] <= b["start"]
        assert a["end"] <= b["start"] + 0.001


def test_repair_holds_a_short_cue_into_the_pause(ctx):
    cues = cues_from([(0.0, 0.3, "Hi"), (2.0, 3.2, "Second caption sits here.")])
    out = run(ctx, "SyllableRules.autofix(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 42, "cpsLimit": 20})))
    first = out["cues"][0]
    assert first["end"] - first["start"] >= 0.85 - 0.001
    assert first["end"] <= 2.0 - 0.083 + 0.001


def test_repair_leaves_a_clean_file_alone(ctx):
    cues = cues_from([(0.0, 2.2, "A clean caption sits here."), (2.5, 4.7, "And a second one follows.")])
    out = run(ctx, "SyllableRules.autofix(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 42, "cpsLimit": 20})))
    assert out["changes"] == []


def test_repair_never_makes_it_worse(ctx):
    cues = cues_from([
        (0.0, 0.6, "Short one"), (0.6, 1.1, "Another short one"),
        (1.1, 1.4, "x"), (1.4, 2.0, "and then this line is quite a bit longer than the space allows"),
    ])
    out = run(ctx, "SyllableRules.autofix(%s, %s)" % (json.dumps(cues), json.dumps({"maxChars": 32, "cpsLimit": 17})))
    assert out["after"]["stats"]["hard"] <= out["before"]["stats"]["hard"]


# ---------------------------------------------------------------- srt

def test_stamp_format(ctx):
    assert run(ctx, "SyllableSRT.stamp(3661.234)") == "01:01:01,234"
    assert run(ctx, "SyllableSRT.stamp(0)") == "00:00:00,000"
    assert run(ctx, "SyllableSRT.stamp(59.9996)") == "00:01:00,000"


def test_round_trip(ctx):
    cues = [{"start": 1.0, "end": 3.2, "lines": ["First line", "second line"]},
            {"start": 3.5, "end": 5.0, "lines": ["Another"]}]
    text = run(ctx, "SyllableSRT.format(%s)" % json.dumps(cues))
    back = run(ctx, "SyllableSRT.parse(%s)" % json.dumps(text))
    assert len(back) == 2
    assert abs(back[0]["start"] - 1.0) < 0.002
    assert abs(back[0]["end"] - 3.2) < 0.002
    assert back[0]["lines"] == ["First line", "second line"]


def test_parse_webvtt(ctx):
    vtt = "WEBVTT\n\n00:01.000 --> 00:03.000 align:middle\nHello there\n\n00:04.000 --> 00:06.000\nSecond\n"
    back = run(ctx, "SyllableSRT.parse(%s)" % json.dumps(vtt))
    assert len(back) == 2
    assert abs(back[0]["start"] - 1.0) < 0.002
    assert back[0]["text"] == "Hello there"


def test_parse_skips_junk(ctx):
    srt = "1\nnot a timestamp\nWhatever\n\n2\n00:00:02,000 --> 00:00:03,000\nReal one\n"
    back = run(ctx, "SyllableSRT.parse(%s)" % json.dumps(srt))
    assert len(back) == 1
    assert back[0]["text"] == "Real one"


def test_parse_strips_markup(ctx):
    srt = "1\n00:00:01,000 --> 00:00:02,000\n<i>Italic</i> and {\\an8} positioned\n"
    back = run(ctx, "SyllableSRT.parse(%s)" % json.dumps(srt))
    assert back[0]["text"] == "Italic and {\\an8} positioned"


def test_parse_time_rejects_junk(ctx):
    assert run(ctx, "SyllableSRT.parseTime('hello')") is None
    assert abs(run(ctx, "SyllableSRT.parseTime('00:00:01,500')") - 1.5) < 1e-9
