/* Syllable — speech segment detection (VAD).
 *
 * Turns a mono sample buffer into the stretches where someone is talking.
 * The rule is deliberately plain arithmetic: frame energy in dBFS, a noise
 * floor taken from the quiet end of the file, two thresholds with hysteresis,
 * and a few duration rules. No model, no network, nothing to download.
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    frameMs: 20,
    hopMs: 10,
    enterDb: 0.38,      // share of the distance between noise floor and speech level
    exitDb: 0.20,
    minSpeechMs: 90,
    minSilenceMs: 140,
    mergeGapMs: 240,
    padMs: 35,
    minPeakDb: -66,
    floorDb: -70
  };

  function frameEnergies(samples, sampleRate, opts) {
    var frame = Math.max(1, Math.round(sampleRate * opts.frameMs / 1000));
    var hop = Math.max(1, Math.round(sampleRate * opts.hopMs / 1000));
    var n = samples.length;
    var count = n < frame ? 0 : 1 + Math.floor((n - frame) / hop);
    var db = new Float64Array(count);
    for (var i = 0; i < count; i++) {
      var off = i * hop, sum = 0;
      for (var j = 0; j < frame; j++) {
        var v = samples[off + j];
        sum += v * v;
      }
      db[i] = 20 * Math.log10(Math.sqrt(sum / frame) + 1e-9);
    }
    return { db: db, hopSec: hop / sampleRate, frameSec: frame / sampleRate };
  }

  function percentile(db, p) {
    if (!db.length) return -180;
    var sorted = Array.prototype.slice.call(db).sort(function (a, b) { return a - b; });
    var idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
    return sorted[idx];
  }

  function median(db) { return percentile(db, 0.5); }

  function detect(samples, sampleRate, options) {
    var opts = {};
    for (var k in DEFAULTS) opts[k] = DEFAULTS[k];
    if (options) for (var q in options) if (options[q] !== undefined) opts[q] = options[q];

    var fe = frameEnergies(samples, sampleRate, opts);
    var db = fe.db;
    if (!db.length) {
      return { segments: [], noiseDb: -180, speechDb: -180, frames: 0, duration: samples.length / sampleRate };
    }

    var noiseDb = Math.max(opts.floorDb, percentile(db, 0.20));
    var speechDb = percentile(db, 0.95);
    var range = speechDb - noiseDb;
    var peak = percentile(db, 1.0);
    var out = { noiseDb: noiseDb, speechDb: speechDb, frames: db.length, duration: samples.length / sampleRate };

    // Too little contrast in the file: there is no speech to find, only a flat floor.
    if (range < 6 || peak < opts.minPeakDb) {
      out.segments = [];
      out.reason = range < 6 ? 'no-contrast' : 'too-quiet';
      return out;
    }

    var enter = noiseDb + Math.max(6, range * opts.enterDb);
    var exit = noiseDb + Math.max(4, range * opts.exitDb);
    out.enterDb = enter;
    out.exitDb = exit;

    var minSpeech = opts.minSpeechMs / 1000;
    var minSilence = opts.minSilenceMs / 1000;
    var hopSec = fe.hopSec;
    var segments = [];
    var inSpeech = false;
    var start = 0;
    var lastLoud = 0;

    for (var i = 0; i < db.length; i++) {
      var t = i * hopSec;
      var loud = db[i] >= enter;
      if (!inSpeech) {
        if (loud) { inSpeech = true; start = t; lastLoud = t; }
      } else {
        if (db[i] >= exit) lastLoud = t;
        // close the segment only after a real stretch below the exit threshold
        if (t - lastLoud >= minSilence) {
          var end = lastLoud + fe.frameSec;
          if (end - start >= minSpeech) {
            segments.push({ start: start, end: end });
          }
          inSpeech = false;
        }
      }
    }
    if (inSpeech) {
      var finalEnd = lastLoud + fe.frameSec;
      if (finalEnd - start >= minSpeech) segments.push({ start: start, end: finalEnd });
    }

    // Bridge the tiny holes a consonant or a breath leaves inside one utterance.
    var mergeGap = opts.mergeGapMs / 1000;
    var merged = [];
    for (var s = 0; s < segments.length; s++) {
      var seg = segments[s];
      var prev = merged[merged.length - 1];
      if (prev && seg.start - prev.end <= mergeGap) {
        prev.end = Math.max(prev.end, seg.end);
      } else {
        merged.push({ start: seg.start, end: seg.end });
      }
    }

    // Pad each side a little: people hear the first phoneme before the frame turns loud.
    var pad = opts.padMs / 1000;
    var duration = samples.length / sampleRate;
    for (var m = 0; m < merged.length; m++) {
      merged[m].start = Math.max(0, merged[m].start - pad);
      merged[m].end = Math.min(duration, merged[m].end + pad);
    }
    // Padding must not close a real pause between two utterances.
    for (var c = 1; c < merged.length; c++) {
      if (merged[c].start < merged[c - 1].end) {
        var mid = (merged[c - 1].end + merged[c].start) / 2;
        merged[c - 1].end = mid;
        merged[c].start = mid;
      }
    }

    out.segments = merged;
    out.speechSec = merged.reduce(function (a, g) { return a + (g.end - g.start); }, 0);
    return out;
  }

  function toEnvelope(samples, sampleRate, buckets) {
    var fe = frameEnergies(samples, sampleRate, { frameMs: 20, hopMs: 20 });
    var n = fe.db.length;
    var per = Math.max(1, Math.ceil(n / buckets));
    var peaks = [], means = [];
    for (var b = 0; b < n; b += per) {
      var top = -180, sum = 0, count = 0;
      for (var i = b; i < Math.min(n, b + per); i++) {
        if (fe.db[i] > top) top = fe.db[i];
        sum += fe.db[i]; count++;
      }
      peaks.push(top);
      means.push(count ? sum / count : -180);
    }
    return { peaks: peaks, means: means, noiseDb: percentile(fe.db, 0.2) };
  }

  root.SyllableVAD = {
    DEFAULTS: DEFAULTS,
    detect: detect,
    frameEnergies: frameEnergies,
    toEnvelope: toEnvelope,
    percentile: percentile,
    median: median
  };
}(typeof globalThis !== 'undefined' ? globalThis : this));
