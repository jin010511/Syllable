/* Syllable — putting a written script on the clock.
 *
 * The input is a script the speaker already wrote and the stretches of audio
 * where they were talking. The output is one start and end time per word.
 *
 * The idea is that people speak roughly one syllable at a time, so a word's
 * share of a sentence is close to its share of syllables. Sentences are laid
 * over the *speaking* time only (pauses are skipped), and a sentence boundary
 * is pulled onto a real pause when one is nearby.
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    maxChars: 20,        // per line; 20 for Korean, ~42 for Latin scripts
    maxLines: 2,
    maxCueSec: 5.0,
    minCueSec: 0.85,
    pauseBreakSec: 0.55, // a cue never steps across a pause longer than this
    snapSec: 0.45,       // how far a sentence edge may move to land on a pause
    snap: true,
    fileSec: 0,          // length of the recording, when the caller knows it
    minGapSec: 0.083,    // air between two captions (two frames at 24 fps)
    minWordSec: 0.06
  };

  function merge(a, b) {
    var o = {}, k;
    for (k in a) o[k] = a[k];
    if (b) for (k in b) if (b[k] !== undefined) o[k] = b[k];
    return o;
  }

  /* ---- syllables -------------------------------------------------------- */

  var HANGUL = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/g;
  var DIGIT_READING = {
    '0': 2, '1': 2, '2': 2, '3': 2, '4': 2, '5': 2, '6': 2, '7': 2, '8': 2, '9': 2
  };

  function syllables(word) {
    if (!word) return 1;
    var text = String(word);
    var count = 0;
    var hangul = text.match(HANGUL);
    if (hangul) count += hangul.length;

    var digits = text.match(/[0-9]/g);
    if (digits) {
      // Digits are read aloud, and a run of them is read slower than one character.
      count += digits.length * DIGIT_READING['0'] / 2 + (digits.length > 1 ? 1 : 0);
    }

    var latin = text.replace(/[^A-Za-z]+/g, ' ').trim();
    if (latin) {
      var groups = latin.toLowerCase().match(/[aeiouy]+/g);
      count += groups ? groups.length : 1;
      // An English word of six letters or more usually carries another beat.
      if (groups && latin.length >= 9 && groups.length === 1) count += 0.5;
    }

    if (count === 0) count = 1; // punctuation-only token still takes a beat
    // Punctuation that ends a thought is spoken as a pause, not a syllable.
    return count;
  }

  function visibleLength(text) {
    // Characters a viewer has to read. Spaces count: the line still occupies them.
    return String(text).replace(/[\u200B-\u200D\uFEFF]/g, '').length;
  }

  /* ---- script -> sentences --------------------------------------------- */

  var SENTENCE_END = /[.!?。？！…]['"”’)\]]*$/;

  function tokenize(script) {
    var words = String(script || '')
      .replace(/\r/g, '')
      .replace(/\n{2,}/g, '\n')
      .split(/\s+/)
      .filter(function (w) { return w.length > 0; });

    var sentences = [];
    var current = [];
    words.forEach(function (raw, i) {
      // A line that ends the paragraph also ends a sentence.
      current.push({ text: raw, weight: syllables(raw), index: i });
      var endsSentence = SENTENCE_END.test(raw);
      if (endsSentence) {
        sentences.push(current);
        current = [];
      }
    });
    if (current.length) sentences.push(current);

    return sentences.map(function (tokens, si) {
      return {
        index: si,
        tokens: tokens.map(function (t) {
          return { text: t.text, weight: t.weight, sourceIndex: t.index };
        }),
        weight: tokens.reduce(function (a, t) { return a + t.weight; }, 0)
      };
    });
  }

  /* ---- the speaking clock ---------------------------------------------- */

  function timeline(segments) {
    var total = 0;
    var rows = segments.map(function (s) {
      var row = { start: s.start, end: s.end, from: total, to: total + (s.end - s.start) };
      total += Math.max(0, s.end - s.start);
      return row;
    });
    return { rows: rows, total: total };
  }

  // A position on the "speaking clock" (pauses removed) turned back into a time.
  function offsetToTime(rows, offset) {
    if (!rows.length) return 0;
    if (offset <= 0) return rows[0].start;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (offset <= r.to) return r.start + (offset - r.from);
    }
    return rows[rows.length - 1].end;
  }

  function boundaryTimes(segments) {
    var out = [];
    segments.forEach(function (s) { out.push(s.start, s.end); });
    return out.sort(function (a, b) { return a - b; });
  }

  function nearestBoundary(times, t, tolerance) {
    var best = null, bestDist = Infinity;
    for (var i = 0; i < times.length; i++) {
      var d = Math.abs(times[i] - t);
      if (d < bestDist) { best = times[i]; bestDist = d; }
    }
    return bestDist <= tolerance ? best : null;
  }

  /* Place every sentence edge on a real pause at once.
   *
   * Each edge wants to sit where its syllable share of the speaking time says,
   * but people do not speak every sentence at the same rate, so the pause nearest
   * to that spot may be half a second away. Picking the cheapest set of pauses in
   * order (a small dynamic program over the boundaries) fixes a boundary a single
   * nearest-neighbour step would refuse to move, while the squared cost stops one
   * slow sentence from dragging its neighbours along. */
  function placeEdges(edges, times, tl, opts) {
    var K = edges.length - 2;           // interior edges to place
    if (K < 1) return null;
    var cands = [0];
    for (var i = 0; i < times.length; i++) {
      var off = timeToOffset(tl.rows, times[i]);
      if (off > 0.02 && off < tl.total - 0.02) cands.push(off);
    }
    cands.sort(function (a, b) { return a - b; });
    var uniq = [];
    for (var c = 0; c < cands.length; c++) {
      if (!uniq.length || cands[c] - uniq[uniq.length - 1] > 0.03) uniq.push(cands[c]);
    }
    if (uniq.length < K) return null;

    var scale = Math.max(0.5, tl.total);
    var INF = 1e9;
    var prev = new Array(uniq.length);
    var back = [];
    for (var j = 0; j < uniq.length; j++) prev[j] = Math.pow((uniq[j] - edges[1]) / scale, 2);
    back.push(new Array(uniq.length).fill(-1));

    for (var k = 2; k <= K; k++) {
      var best = INF, bestIdx = -1;
      var running = new Array(uniq.length);
      var runningIdx = new Array(uniq.length);
      for (var m = 0; m < uniq.length; m++) {
        if (prev[m] < best) { best = prev[m]; bestIdx = m; }
        running[m] = best;
        runningIdx[m] = bestIdx;
      }
      var cur = new Array(uniq.length);
      var bk = new Array(uniq.length);
      for (var n = 0; n < uniq.length; n++) {
        // a boundary must sit strictly after the one before it
        var from = n > 0 ? n - 1 : -1;
        var base = from >= 0 ? running[from] : INF;
        var parent = from >= 0 ? runningIdx[from] : -1;
        cur[n] = base + Math.pow((uniq[n] - edges[k]) / scale, 2);
        bk[n] = parent;
      }
      back.push(bk);
      prev = cur;
    }

    var lastBest = 0;
    for (var z = 1; z < uniq.length; z++) if (prev[z] < prev[lastBest]) lastBest = z;
    if (!isFinite(prev[lastBest]) || prev[lastBest] >= INF) return null;

    var chosen = new Array(K);
    var idx = lastBest;
    for (var step = K; step >= 2; step--) {
      chosen[step - 1] = uniq[idx];
      idx = back[step - 1][idx];
      if (idx < 0 && step > 2) return null;
    }
    chosen[0] = uniq[idx >= 0 ? idx : 0];

    var out = [0];
    for (var s = 0; s < K; s++) out.push(chosen[s]);
    out.push(tl.total);
    return out;
  }

  /* ---- words on the clock ---------------------------------------------- */

  function distribute(tokens, from, to, speechRows) {
    // Spread the tokens over the parts of [from, to] where somebody is speaking.
    var totalWeight = tokens.reduce(function (a, t) { return a + t.weight; }, 0) || tokens.length;
    var pieces = [];
    speechRows.forEach(function (r) {
      var a = Math.max(r.start, from);
      var b = Math.min(r.end, to);
      if (b - a > 0.04) pieces.push({ start: a, end: b, len: b - a });
    });
    if (!pieces.length) pieces = [{ start: from, end: to, len: Math.max(0.001, to - from) }];

    var totalLen = pieces.reduce(function (a, p) { return a + p.len; }, 0) || 0.001;
    var out = [];
    var acc = 0;
    var weightsDone = 0;
    var pieceIndex = 0;
    var pieceUsed = 0;

    tokens.forEach(function (tok) {
      var w = tok.weight / totalWeight;
      var startShare = acc;
      var endShare = acc + w;
      acc = endShare;
      weightsDone += tok.weight;

      var start = shareToTime(pieces, totalLen, startShare);
      var end = shareToTime(pieces, totalLen, endShare);
      if (end - start < 0.05) end = Math.min(to, start + 0.05);
      if (end > to) end = to;
      out.push({ text: tok.text, weight: tok.weight, start: start, end: Math.max(start, end) });
    });
    void weightsDone; void pieceIndex; void pieceUsed;
    return out;
  }

  function shareToTime(pieces, totalLen, share) {
    var target = share * totalLen;
    var acc = 0;
    for (var i = 0; i < pieces.length; i++) {
      if (target <= acc + pieces[i].len) return pieces[i].start + (target - acc);
      acc += pieces[i].len;
    }
    return pieces[pieces.length - 1].end;
  }

  function alignWords(script, segments, options) {
    var opts = merge(DEFAULTS, options);
    var sentences = tokenize(script);
    if (!sentences.length || !segments.length) {
      return { words: [], cues: [], sentences: sentences.length, snapped: 0, speechSec: 0 };
    }

    var tl = timeline(segments);
    var totalWeight = sentences.reduce(function (a, s) { return a + s.weight; }, 0) || sentences.length;

    // Where each sentence should begin and end, in speaking time.
    var edges = [0];
    var cum = 0;
    sentences.forEach(function (s) {
      cum += s.weight;
      edges.push(tl.total * cum / totalWeight);
    });

    // Pull interior edges onto real pauses when one is close by, choosing the
    // whole set at once so a slow speaker cannot push one boundary far off.
    var times = boundaryTimes(segments);
    var snapped = 0;
    if (opts.snap && sentences.length > 1 && times.length) {
      var picked = placeEdges(edges, times, tl, opts);
      if (picked) {
        for (var pi = 0; pi < picked.length; pi++) {
          if (Math.abs(picked[pi] - edges[pi]) > 0.001) snapped++;
        }
        edges = picked;
      }
    }

    var words = [];
    for (var si = 0; si < sentences.length; si++) {
      var from = offsetToTime(tl.rows, edges[si]);
      var to = offsetToTime(tl.rows, edges[si + 1]);
      if (to <= from) to = from + 0.1;
      var placed = distribute(sentences[si].tokens, from, to, tl.rows);
      placed.forEach(function (w) {
        w.sentence = si;
        w.lastInSentence = false;
        words.push(w);
      });
      words[words.length - 1].lastInSentence = true;
    }

    tidy(words, opts);
    var cues = buildCues(words, opts);
    return {
      words: words,
      cues: cues,
      sentences: sentences.length,
      snapped: snapped,
      speechSec: tl.total
    };
  }

  function timeToOffset(rows, t) {
    for (var i = 0; i < rows.length; i++) {
      if (t <= rows[i].start) return rows[i].from;
      if (t <= rows[i].end) return rows[i].from + (t - rows[i].start);
    }
    return rows.length ? rows[rows.length - 1].to : 0;
  }

  function tidy(words, opts) {
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (w.end - w.start < opts.minWordSec) w.end = w.start + opts.minWordSec;
      if (i + 1 < words.length && w.end > words[i + 1].start) {
        w.end = Math.max(w.start + 0.02, words[i + 1].start);
      }
    }
  }

  /* ---- words -> cues --------------------------------------------------- */

  function joinWords(list) {
    return list.map(function (w) { return w.text; }).join(' ');
  }

  function buildCues(words, options) {
    var opts = merge(DEFAULTS, options);
    var limit = opts.maxChars * opts.maxLines;
    var cues = [];
    var open = null;

    function close() {
      if (!open) return;
      var lines = wrapLines(open.words, opts.maxChars, opts.maxLines);
      cues.push({
        start: open.words[0].start,
        end: open.words[open.words.length - 1].end,
        words: open.words.slice(),
        lines: lines || [joinWords(open.words)],
        text: joinWords(open.words)
      });
      open = null;
    }

    words.forEach(function (w) {
      if (!open) {
        open = { words: [w] };
        return;
      }
      var startedAt = open.words[0].start;
      var prev = open.words[open.words.length - 1];
      var candidate = open.words.concat([w]);
      var chars = visibleLength(joinWords(candidate));
      var tooLong = chars > limit;
      var tooSlow = w.end - startedAt > opts.maxCueSec;
      var acrossPause = w.start - prev.end > opts.pauseBreakSec;
      var newSentence = prev.lastInSentence && opts.preferSentenceBreak !== false;
      var lines = wrapLines(candidate, opts.maxChars, opts.maxLines);
      var unwrappable = !lines;

      if (tooLong || tooSlow || acrossPause || newSentence || unwrappable) {
        close();
        open = { words: [w] };
      } else {
        open.words.push(w);
      }
    });
    close();
    // Leave the standard gap between captions: a caption ends two frames before
    // the next word starts, so two lines never sit on screen at the same moment.
    for (var g = 1; g < cues.length; g++) {
      var gap = cues[g].start - cues[g - 1].end;
      if (gap < opts.minGapSec) {
        var cut = cues[g].start - opts.minGapSec;
        if (cut > cues[g - 1].start + Math.min(opts.minCueSec, 0.5)) cues[g - 1].end = cut;
      }
    }
    return cues;
  }

  /* Pick the break that leaves the two lines closest in length. */
  function wrapLines(words, maxChars, maxLines) {
    var texts = words.map(function (w) { return w.text; });
    var whole = texts.join(' ');
    if (visibleLength(whole) <= maxChars) return [whole];
    if (maxLines < 2) return null;

    var best = null, bestScore = Infinity;
    for (var i = 1; i < texts.length; i++) {
      var a = texts.slice(0, i).join(' ');
      var b = texts.slice(i).join(' ');
      var la = visibleLength(a), lb = visibleLength(b);
      if (la > maxChars || lb > maxChars) continue;
      // Balanced lines read better than a long line and a stub.
      var score = Math.abs(la - lb) + (lb < 4 ? 3 : 0);
      if (/\S[,;:]$/.test(a)) score += 2;      // do not hang a comma at the break
      if (score < bestScore) { bestScore = score; best = [a, b]; }
    }
    if (best) return best;

    // Nothing fits in two lines: hand back the greedy wrap and let the rules complain.
    if (maxLines >= 3) {
      var lines = [], line = '';
      texts.forEach(function (t) {
        var trial = line ? line + ' ' + t : t;
        if (visibleLength(trial) <= maxChars) line = trial;
        else { if (line) lines.push(line); line = t; }
      });
      if (line) lines.push(line);
      return lines;
    }
    return null;
  }

  root.SyllableAlign = {
    DEFAULTS: DEFAULTS,
    syllables: syllables,
    visibleLength: visibleLength,
    tokenize: tokenize,
    wrapLines: wrapLines,
    buildCues: buildCues,
    alignWords: alignWords,
    run: alignWords
  };
}(typeof globalThis !== 'undefined' ? globalThis : this));
