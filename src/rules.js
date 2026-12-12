/* Syllable — readability rules and the repair pass.
 *
 * The thresholds are the ones broadcasters and streaming platforms publish for
 * subtitles: two lines at most, a character budget per line, a reading speed
 * ceiling in characters per second, a floor and a ceiling on how long a caption
 * may sit on screen, and a minimum gap so two captions never touch.
 *
 * The repair pass only does things a human subtitler would accept: it re-wraps
 * lines at a word boundary, borrows time from the pause beside a caption, splits
 * one that sits too long, merges two that touch, and keeps every word where the
 * speaker said it. It never rewrites the words, and when a caption simply cannot
 * be fixed without cutting text it says so instead of pretending.
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    maxChars: 20,
    maxLines: 2,
    cpsLimit: 15,
    minCueSec: 0.85,
    maxCueSec: 5.0,
    minGapSec: 0.083,
    stubChars: 4,
    fileSec: 0
  };

  var KO_PARTICLE = /^(은|는|이|가|을|를|에|에서|의|와|과|로|으로|도|만|까지|부터|처럼|보다)$/;
  var KO_PARTICLE_END = /(은|는|이|가|을|를|에서|에게|으로|로|와|과|의|도|만|까지|부터)$/;

  function merge(a, b) {
    var o = {}, k;
    for (k in a) o[k] = a[k];
    if (b) for (k in b) if (b[k] !== undefined) o[k] = b[k];
    return o;
  }

  function round(n) { return Math.round(n * 100) / 100; }

  function visibleLength(text) {
    return String(text || '').replace(/[\u200B-\u200D\uFEFF]/g, '').length;
  }

  function cueText(cue) {
    if (cue.lines && cue.lines.length) return cue.lines.join(' ');
    if (cue.text) return String(cue.text).replace(/\s+/g, ' ').trim();
    if (cue.words) return cue.words.map(function (w) { return w.text; }).join(' ');
    return '';
  }

  function wordsOf(cue, opts) {
    if (cue.words && cue.words.length) {
      return cue.words.map(function (w) {
        return { text: w.text, start: w.start, end: w.end };
      });
    }
    // An imported caption has no word timings; spread them so the rest of the
    // pipeline (splitting, wrapping) has something to work with.
    var texts = cueText(cue).split(/\s+/).filter(Boolean);
    if (!texts.length) return [];
    var total = texts.reduce(function (a, t) { return a + Math.max(1, String(t).length); }, 0);
    var t0 = cue.start, dur = Math.max(0.01, cue.end - cue.start), acc = 0;
    return texts.map(function (t) {
      var share = Math.max(1, String(t).length) / total;
      var s = t0 + dur * acc;
      acc += share;
      return { text: t, start: s, end: t0 + dur * acc };
    });
  }

  function wrap(words, opts) {
    var lines = root.SyllableAlign
      ? root.SyllableAlign.wrapLines(words, opts.maxChars, opts.maxLines)
      : null;
    return lines;
  }

  function makeCue(words, opts) {
    words = words.map(function (w) { return { text: w.text, start: w.start, end: w.end }; });
    var text = words.map(function (w) { return w.text; }).join(' ');
    var lines = wrap(words, opts) || [text];
    return { start: words[0].start, end: words[words.length - 1].end, words: words, text: text, lines: lines };
  }

  /* ---- reading ---------------------------------------------------------- */

  function analyze(cues, options) {
    var opts = merge(DEFAULTS, options);
    var issues = [];
    var stats = { cues: cues.length, chars: 0, speechSec: 0, maxCps: 0, cpsSum: 0 };

    cues.forEach(function (cue, i) {
      var text = cueText(cue);
      var chars = visibleLength(text.replace(/\s+/g, ' '));
      var dur = cue.end - cue.start;
      var cps = dur > 0 ? chars / dur : 999;
      stats.chars += chars;
      stats.speechSec += Math.max(0, dur);
      stats.cpsSum += cps;
      if (cps > stats.maxCps) stats.maxCps = cps;

      var lines = cue.lines && cue.lines.length ? cue.lines : [text];
      var longest = lines.reduce(function (a, l) { return Math.max(a, visibleLength(l)); }, 0);
      var longestWord = Math.max(0, text.split(/\s+/).reduce(function (a, w) { return Math.max(a, visibleLength(w)); }, 0));

      if (cps > opts.cpsLimit + 0.01) {
        issues.push({ code: 'cps', cue: i, hard: true, value: round(cps), limit: opts.cpsLimit,
          message: 'Reads at ' + round(cps) + ' characters a second (limit ' + opts.cpsLimit + ')' });
      }
      if (longest > opts.maxChars) {
        issues.push({ code: 'line-length', cue: i, hard: longestWord <= opts.maxChars,
          value: longest, limit: opts.maxChars,
          message: (longestWord > opts.maxChars ? 'One word is ' + longestWord + ' characters and cannot be broken' :
            'A line is ' + longest + ' characters (limit ' + opts.maxChars + ')') });
      }
      if (lines.length > opts.maxLines) {
        issues.push({ code: 'lines', cue: i, hard: true, value: lines.length, limit: opts.maxLines,
          message: lines.length + ' lines on screen (limit ' + opts.maxLines + ')' });
      }
      if (dur < opts.minCueSec - 0.001) {
        issues.push({ code: 'short', cue: i, hard: true, value: round(dur), limit: opts.minCueSec,
          message: 'On screen for ' + round(dur) + 's (minimum ' + opts.minCueSec + 's)' });
      }
      if (dur > opts.maxCueSec + 0.001) {
        issues.push({ code: 'long', cue: i, hard: true, value: round(dur), limit: opts.maxCueSec,
          message: 'On screen for ' + round(dur) + 's (maximum ' + opts.maxCueSec + 's)' });
      }
      if (i > 0) {
        var gap = cue.start - cues[i - 1].end;
        if (gap < -0.001) {
          issues.push({ code: 'overlap', cue: i, hard: true, value: round(gap), limit: 0,
            message: 'Overlaps the caption before it by ' + round(-gap) + 's' });
        } else if (gap < opts.minGapSec - 0.001) {
          issues.push({ code: 'gap', cue: i, hard: true, value: round(gap), limit: opts.minGapSec,
            message: 'Only ' + round(gap) + 's of air between captions (minimum ' + opts.minGapSec + 's)' });
        }
      }
      if (lines.length === 2) {
        var l1 = lines[0].trim(), l2 = lines[1].trim();
        var firstWord = l2.split(/\s+/)[0] || '';
        if (KO_PARTICLE.test(firstWord) || KO_PARTICLE_END.test(l1.split(/\s+/).pop() || '')) {
          issues.push({ code: 'weak-break', cue: i, hard: false, value: l1.slice(-4) + ' / ' + l2.slice(0, 6),
            message: 'Line break splits a phrase ("' + l1.slice(-8) + '" / "' + l2.slice(0, 8) + '")' });
        }
        if (visibleLength(l2) < opts.stubChars) {
          issues.push({ code: 'stub', cue: i, hard: false, value: visibleLength(l2),
            message: 'Second line is only ' + visibleLength(l2) + ' characters' });
        }
      }
    });

    stats.meanCps = cues.length ? stats.cpsSum / cues.length : 0;
    stats.hard = issues.filter(function (i) { return i.hard; }).length;
    stats.soft = issues.length - stats.hard;
    return { issues: issues, stats: stats };
  }

  /* ---- repair ----------------------------------------------------------- */

  function chars(cue) { return visibleLength(cueText(cue)); }
  function dur(cue) { return Math.max(0, cue.end - cue.start); }
  function cps(cue) { return chars(cue) / Math.max(0.001, dur(cue)); }

  function autofix(input, options) {
    var opts = merge(DEFAULTS, options);
    var before = analyze(input, opts);
    var cues = input.map(function (c) {
      return makeCue(wordsOf(c, opts), opts);
    });
    cues.sort(function (a, b) { return a.start - b.start; });
    var changes = [];

    // 1. Two captions touching with almost no air: keep them together.
    var merged = [cues[0]];
    for (var i = 1; i < cues.length; i++) {
      var prev = merged[merged.length - 1];
      var gap = cues[i].start - prev.end;
      var together = prev.words.concat(cues[i].words);
      if (gap < opts.minGapSec * 1.5 &&
          cues[i].end - prev.start <= opts.maxCueSec &&
          chars({ lines: [together.map(function (w) { return w.text; }).join(' ')] }) <= opts.maxChars * opts.maxLines) {
        merged[merged.length - 1] = makeCue(together, opts);
        changes.push({ code: 'gap', action: 'merge', detail: 'two touching captions became one' });
      } else {
        merged.push(cues[i]);
      }
    }
    cues = merged;

    // 2. Re-wrap every caption at a word boundary.
    cues.forEach(function (cue) {
      var lines = wrap(cue.words, opts);
      if (lines && lines.join(' ') !== cue.lines.join(' ')) {
        cue.lines = lines;
        changes.push({ code: 'line-length', action: 're-wrap', detail: 'lines balanced at a word boundary' });
      }
    });

    // 3. Borrow time from the pause beside a caption that is short or too fast.
    for (var e = 0; e < cues.length; e++) {
      var c = cues[e];
      var limit = (opts.fileSec && opts.fileSec > 0) ? opts.fileSec : Infinity;
      var nextStart = e + 1 < cues.length ? cues[e + 1].start - opts.minGapSec : limit;
      var wanted = Math.max(
        opts.minCueSec,
        cps(c) > opts.cpsLimit ? (chars(c) / opts.cpsLimit) : 0
      );
      var room = Math.min(nextStart, c.start + opts.maxCueSec) - c.end;
      var add = Math.min(Math.max(0, wanted - dur(c)), Math.max(0, room));
      if (add > 0.005) {
        c.end += add;
        changes.push({ code: dur(c) < opts.minCueSec ? 'short' : 'cps', action: 'extend',
          detail: 'held ' + round(add) + 's longer into the pause' });
      }
    }

    // 4. A caption that sits too long is split at a word boundary.
    var split = [];
    cues.forEach(function (c) {
      if (dur(c) > opts.maxCueSec && c.words.length > 1) {
        var halves = splitBalanced(c.words, opts);
        if (halves) {
          split.push(makeCue(halves[0], opts), makeCue(halves[1], opts));
          changes.push({ code: 'long', action: 'split', detail: '"' + c.text + '" became two captions' });
          return;
        }
      }
      split.push(c);
    });
    cues = split;

    // 5. No overlaps, no captions touching.
    for (var g = 1; g < cues.length; g++) {
      var gap2 = cues[g].start - cues[g - 1].end;
      if (gap2 < opts.minGapSec - 0.001) {
        var target = cues[g].start - opts.minGapSec;
        if (target > cues[g - 1].start + 0.08) {
          cues[g - 1].end = target;
          changes.push({ code: gap2 < 0 ? 'overlap' : 'gap', action: 'trim', detail: 'shortened to leave a gap' });
        } else {
          cues[g].start = Math.min(cues[g].end - 0.08, cues[g - 1].end + opts.minGapSec);
          changes.push({ code: gap2 < 0 ? 'overlap' : 'gap', action: 'shift', detail: 'started later' });
        }
      }
    }

    cues = cues.filter(function (c) { return chars(c) > 0; });
    cues.forEach(function (c, i) { c.index = i; });

    var after = analyze(cues, opts);
    return {
      cues: cues,
      before: before,
      after: after,
      changes: changes,
      fixedHard: Math.max(0, before.stats.hard - after.stats.hard),
      remaining: after.issues.filter(function (x) { return x.hard; })
    };
  }

  function splitBalanced(words, opts) {
    if (words.length < 2) return null;
    var best = null, bestScore = Infinity;
    for (var i = 1; i < words.length; i++) {
      var left = words.slice(0, i);
      var right = words.slice(i);
      var leftDur = left[left.length - 1].end - left[0].start;
      var rightDur = right[right.length - 1].end - right[0].start;
      if (leftDur < 0.55 || rightDur < 0.55) continue;
      var la = left.map(function (w) { return w.text; }).join(' ');
      var lb = right.map(function (w) { return w.text; }).join(' ');
      var score = Math.abs(la.length - lb.length);
      if (visibleLength(la) > opts.maxChars * opts.maxLines || visibleLength(lb) > opts.maxChars * opts.maxLines) score += 100;
      if (/[,;:]$/.test(la)) score += 4;
      if (score < bestScore) { bestScore = score; best = [left, right]; }
    }
    return best;
  }

  root.SyllableRules = {
    DEFAULTS: DEFAULTS,
    analyze: analyze,
    autofix: autofix,
    cueText: cueText,
    wordsOf: wordsOf,
    visibleLength: visibleLength,
    cps: cps
  };
}(typeof globalThis !== 'undefined' ? globalThis : this));
