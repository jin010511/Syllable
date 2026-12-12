/* Test-only signal generator.
 *
 * Builds a buffer that behaves like speech for the purpose of measuring the
 * detector: broadband noise at a known floor, and "utterances" made of three
 * harmonics with a 20 ms attack and 30 ms release, at a known level and with
 * known edges. Deterministic from its seed, so a failure can be reproduced.
 *
 * This file is not loaded by the page.
 */
(function (root) {
  'use strict';

  function rng(seed) {
    var s = (seed >>> 0) || 1;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296 - 0.5;
    };
  }

  function dbToAmp(db) { return Math.pow(10, db / 20); }

  function build(spec) {
    var sr = spec.sampleRate || 16000;
    var duration = spec.duration;
    var n = Math.max(1, Math.round(sr * duration));
    var out = new Float32Array(n);
    var rand = rng(spec.seed === undefined ? 7 : spec.seed);
    var noise = dbToAmp(spec.noiseDb === undefined ? -60 : spec.noiseDb);
    for (var i = 0; i < n; i++) out[i] = rand() * 2 * noise;

    var bursts = spec.bursts || [];
    for (var b = 0; b < bursts.length; b++) {
      var seg = bursts[b];
      var amp = dbToAmp(seg.db === undefined ? -20 : seg.db);
      var f0 = seg.f0 || 145;
      var s0 = Math.max(0, Math.round(seg.start * sr));
      var s1 = Math.min(n, Math.round(seg.end * sr));
      for (var j = s0; j < s1; j++) {
        var t = (j - s0) / sr;
        var tail = (s1 - j) / sr;
        var env = Math.min(1, t / 0.02, tail / 0.03);
        if (env <= 0) continue;
        var v = Math.sin(2 * Math.PI * f0 * t)
          + 0.5 * Math.sin(2 * Math.PI * f0 * 2 * t)
          + 0.28 * Math.sin(2 * Math.PI * f0 * 3 * t + 0.7);
        out[j] += (v / 1.78) * amp * env;
      }
    }
    return out;
  }

  /* Lay a list of words end to end, each one a burst whose length follows its
   * syllable count, with a short gap between words inside a sentence and a
   * longer pause between sentences. Returns the buffer and the truth. */
  function speakSentences(opts) {
    var sr = opts.sampleRate || 16000;
    var perSyllable = opts.perSyllable || 0.19;
    var gap = opts.wordGap === undefined ? 0.045 : opts.wordGap;
    var pause = opts.pause === undefined ? 0.55 : opts.pause;
    var lead = opts.lead === undefined ? 0.35 : opts.lead;
    var speeds = opts.speeds || [];
    var bursts = [];
    var truth = [];
    var t = lead;
    var sentences = opts.sentences;
    for (var si = 0; si < sentences.length; si++) {
      var words = sentences[si];
      var rate = speeds[si] === undefined ? 1 : speeds[si];
      for (var wi = 0; wi < words.length; wi++) {
        var text = words[wi];
        var syl = root.SyllableAlign.syllables(text);
        var len = Math.max(0.12, syl * perSyllable * rate);
        bursts.push({ start: t, end: t + len, db: opts.db === undefined ? -20 : opts.db, f0: 130 + 12 * (si % 3) });
        truth.push({ text: text, start: t, end: t + len, sentence: si });
        t += len + gap;
      }
      t += pause - gap;
    }
    var duration = t + 0.3;
    return {
      samples: build({
        sampleRate: sr, duration: duration, noiseDb: opts.noiseDb, seed: opts.seed, bursts: bursts
      }),
      truth: truth,
      duration: duration,
      sampleRate: sr
    };
  }

  root.SynthVoice = { build: build, speakSentences: speakSentences, rng: rng };
}(typeof globalThis !== 'undefined' ? globalThis : this));
