/* Syllable — the page itself.
 *
 * One state object, one pipeline: decode -> speech map -> words on the clock ->
 * cues -> readability checks -> repair. Everything here runs locally.
 */
(function () {
  'use strict';

  var S = window.SyllableVAD, A = window.SyllableAlign, R = window.SyllableRules, F = window.SyllableSRT;

  var PROFILES = {
    en: { maxChars: 42, cpsLimit: 20, lang: 'en' },
    ko: { maxChars: 20, cpsLimit: 15, lang: 'ko' }
  };

  var state = {
    file: null,
    url: null,
    buffer: null,
    samples: null,
    sampleRate: 44100,
    duration: 0,
    vad: null,
    result: null,
    cues: [],
    issues: null,
    mode: 'align',
    envelope: null,
    isVideo: false,
    fixed: false,
    report: null
  };

  var el = {};
  ['file', 'drop', 'file-line', 'sample', 'sample-credit', 'script', 'lang', 'run', 'run-hint',
    'mode-srt', 'srt-input', 'srt-text', 'run-srt', 'load-messy', 'panel-map', 'wave', 'map-stats',
    'panel-cues', 'cues-hint', 'verdict', 'timeline', 'cue-body', 'fix', 'fix-note', 'issues',
    'issues-summary', 'issue-list', 'download-srt', 'download-vtt', 'copy', 'panel-player',
    'screen', 'stage', 'video', 'audio', 'captions', 'play', 'clock', 'measure-table'
  ].forEach(function (id) { el[id] = document.getElementById(id); });

  /* ---- small helpers --------------------------------------------------- */

  function fmt(sec) {
    if (!isFinite(sec)) sec = 0;
    var m = Math.floor(sec / 60), s = sec - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
  }

  function profile() { return PROFILES[el.lang.value] || PROFILES.en; }

  function opts() {
    var p = profile();
    return {
      maxChars: p.maxChars,
      maxLines: 2,
      cpsLimit: p.cpsLimit,
      minCueSec: 0.85,
      maxCueSec: 5.0,
      minGapSec: 0.083,
      fileSec: state.duration || 0
    };
  }

  function toast(msg) {
    el['run-hint'].textContent = msg;
  }

  // A page that fails silently is worse than one that says what broke.
  window.addEventListener('error', function (event) {
    var hint = document.getElementById('run-hint');
    if (hint) hint.textContent = 'The page script stopped: ' + (event.message || 'unknown error');
  });

  /* ---- input ----------------------------------------------------------- */

  function setFile(file) {
    state.file = file;
    state.isVideo = /^video\//.test(file.type) || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    if (state.url) URL.revokeObjectURL(state.url);
    state.url = URL.createObjectURL(file);
    el['file-line'].hidden = false;
    el['file-line'].textContent = file.name + ' · ' + (file.size / 1048576).toFixed(1) + ' MB';
    el['run-hint'].textContent = 'Decoding the audio…';
    decode(state.url).then(function (decoded) {
      state.buffer = decoded.buffer;
      state.samples = decoded.samples;
      state.sampleRate = decoded.sampleRate;
      state.duration = decoded.duration;
      toast('Decoded ' + fmt(decoded.duration).replace(':', 'm ') + 's. Press Build captions.');
      refreshRunButton();
    }).catch(function (err) {
      toast('This file could not be decoded: ' + err.message);
    });
  }

  function decode(url) {
    return new Promise(function (resolve, reject) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      var ctx = new Ctx();
      fetch(url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
        ctx.decodeAudioData(ab, function (buf) {
          var ch = buf.numberOfChannels, len = buf.length;
          var mixed = new Float32Array(len);
          for (var c = 0; c < ch; c++) {
            var data = buf.getChannelData(c);
            for (var i = 0; i < len; i++) mixed[i] += data[i] / ch;
          }
          ctx.close();
          resolve({ buffer: buf, samples: mixed, sampleRate: buf.sampleRate, duration: buf.duration });
        }, function (e) { ctx.close(); reject(new Error('unsupported codec')); });
      }).catch(reject);
    });
  }

  function refreshRunButton() {
    var hasAudio = !!state.samples;
    var hasText = el.script.value.trim().length > 12;
    el.run.disabled = !(hasAudio && hasText);
    if (hasAudio && !hasText) toast('Now paste the words that were said.');
    else if (!hasAudio && hasText) toast('Now load the recording.');
  }

  /* ---- pipeline -------------------------------------------------------- */

  function build() {
    if (!state.samples) return;
    var started = performance.now();
    var vad = S.detect(state.samples, state.sampleRate, {});
    state.vad = vad;

    if (!vad.segments.length) {
      render();
      el.verdict.innerHTML = '<span class="big bad">No speech found</span>' +
        '<span class="small">The file is either silent or too even in level for the thresholds to work with. ' +
        'Try a recording with a real pause in it.</span>';
      el['panel-cues'].hidden = false;
      return;
    }

    var aligned = A.alignWords(el.script.value, vad.segments, opts());
    state.result = aligned;
    state.cues = aligned.cues;
    state.fixed = false;
    state.mode = 'align';
    state.issues = R.analyze(state.cues, opts());
    state.report = {
      ms: Math.round(performance.now() - started),
      speechSec: vad.speechSec,
      words: aligned.words.length,
      sentences: aligned.sentences,
      snapped: aligned.snapped,
      segments: vad.segments.length
    };

    render();
  }

  function fix() {
    var started = performance.now();
    var out = R.autofix(state.cues, opts());
    state.cues = out.cues;
    state.issues = out.after;
    state.fixed = true;
    state.fixMs = Math.round(performance.now() - started);
    state.fixSummary = { fixed: out.fixedHard, changes: out.changes.length, remaining: out.remaining.length };
    render();
    el['fix-note'].hidden = false;
    el['fix-note'].textContent = 'Repaired ' + out.fixedHard + ' of the flagged captions in ' + state.fixMs +
      ' ms (' + out.changes.length + ' edits), without moving a word off its syllable.' +
      (out.remaining.length
        ? ' ' + out.remaining.length + ' still needs fewer words: the recording leaves no pause to hold them longer.'
        : ' Every caption now passes.');
  }

  function checkSrt() {
    var cues = F.parse(el['srt-text'].value);
    if (!cues.length) { toast('No captions found in that text.'); return; }
    state.mode = 'srt';
    state.cues = cues.map(function (c) {
      return { start: c.start, end: c.end, lines: c.lines, text: c.text, words: R.wordsOf(c, opts()) };
    });
    state.fixed = false;
    state.issues = R.analyze(state.cues, opts());
    state.report = { ms: 0, srt: true, words: 0 };
    el['panel-map'].hidden = true;
    el['panel-player'].hidden = true;
    render();
  }

  /* ---- rendering ------------------------------------------------------- */

  function render() {
    el['panel-cues'].hidden = false;
    renderVerdict();
    renderCues();
    renderIssues();
    renderTimeline();
    if (state.mode === 'align') {
      el['panel-map'].hidden = false;
      renderMap();
      el['panel-player'].hidden = false;
      setUpPlayer();
    }
    drawWave();
  }

  function renderVerdict() {
    var st = state.issues.stats;
    var hard = st.hard, soft = st.soft;
    var bits = [];
    if (hard) {
      bits.push('<span class="big bad">' + hard + ' caption' + (hard === 1 ? '' : 's') + ' break a readability limit</span>');
    } else {
      bits.push('<span class="big ok">Every caption passes the limits</span>');
    }
    if (soft) bits.push('<span class="small">' + soft + ' soft note' + (soft === 1 ? '' : 's') + ' (line-break phrasing, short second line)</span>');
    if (state.report && state.report.ms) {
      bits.push('<span class="small">' + state.report.words + ' words timed in ' + state.report.ms + ' ms</span>');
    }
    el.verdict.innerHTML = bits.join('');
    el.fix.hidden = !hard;
    el.fix.textContent = 'Repair ' + hard + ' caption' + (hard === 1 ? '' : 's');
    el['download-srt'].hidden = false;
    el['download-vtt'].hidden = false;
    el.copy.hidden = false;
  }

  function renderCues() {
    var o = opts();
    var rows = state.cues.map(function (cue, i) {
      var dur = Math.max(0.001, cue.end - cue.start);
      var chars = R.visibleLength((cue.lines && cue.lines.join(' ')) || cue.text);
      var cps = chars / dur;
      var cls = cps > o.cpsLimit ? 'bad' : '';
      var cpsCls = cps > o.cpsLimit ? 'cps-bad' : 'cps-ok';
      var lines = (cue.lines && cue.lines.length ? cue.lines : [cue.text])
        .map(function (l) { return escapeHtml(l); }).join('<br>');
      return '<tr class="' + cls + '" data-i="' + i + '">' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + F.stamp(cue.start) + '</td>' +
        '<td>' + F.stamp(cue.end) + '</td>' +
        '<td class="' + cpsCls + '">' + cps.toFixed(1) + '</td>' +
        '<td class="cap">' + lines + '</td></tr>';
    });
    el['cue-body'].innerHTML = rows.join('');
    el['cues-hint'].textContent = state.cues.length + ' captions · ' +
      (state.issues.stats.chars) + ' characters · worst reading speed ' +
      state.issues.stats.maxCps.toFixed(1) + ' cps';
  }

  function renderIssues() {
    var issues = state.issues.issues.slice().sort(function (a, b) {
      return (b.hard ? 1 : 0) - (a.hard ? 1 : 0);
    });
    el.issues.hidden = issues.length === 0;
    el['issues-summary'].textContent = issues.length === 0
      ? 'What the checks found'
      : 'What the checks found · ' + issues.length + ' item' + (issues.length === 1 ? '' : 's');
    el['issue-list'].innerHTML = issues.slice(0, 14).map(function (i) {
      return '<li><code>#' + (i.cue + 1) + '</code> ' + escapeHtml(i.message) + '</li>';
    }).join('') + (issues.length > 14 ? '<li class="small">…and ' + (issues.length - 14) + ' more</li>' : '');
  }

  function renderTimeline() {
    if (!state.duration) { el.timeline.hidden = true; return; }
    el.timeline.hidden = false;
    var total = state.duration;
    var o = opts();
    var html = state.cues.map(function (cue) {
      var dur = Math.max(0.001, cue.end - cue.start);
      var chars = R.visibleLength(cue.text);
      var bad = chars / dur > o.cpsLimit;
      var left = (cue.start / total) * 100;
      var width = Math.max(0.25, ((cue.end - cue.start) / total) * 100);
      return '<span class="tl-cue' + (bad ? ' bad' : '') + '" style="left:' + left.toFixed(3) + '%;width:' + width.toFixed(3) + '%"></span>';
    }).join('');
    el.timeline.innerHTML = html;
  }

  function renderMap() {
    var v = state.vad;
    var st = [
      card(v.segments.length, 'speech segments', ''),
      card(Math.round(v.speechSec) + 's', 'of ' + Math.round(state.duration) + 's speaking',
        Math.round(100 * v.speechSec / Math.max(0.001, state.duration)) + '% of the file', 'ok'),
      card(Math.round(v.noiseDb) + ' dB', 'noise floor', '20th percentile'),
      card(state.report.snapped + '/' + Math.max(0, state.report.sentences - 1), 'sentences snapped to a pause', 'within 450 ms'),
      card(state.cues.length, 'captions built', '')
    ];
    el['map-stats'].innerHTML = st.join('');
  }

  function card(value, label, sub, cls) {
    return '<div class="stat ' + (cls || '') + '"><b>' + value + '</b><span>' + label + '</span>' +
      (sub ? '<span class="small">' + sub + '</span>' : '') + '</div>';
  }

  /* ---- waveform -------------------------------------------------------- */

  function drawWave() {
    var canvas = el.wave;
    if (!canvas || !state.samples || state.mode !== 'align') return;
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    if (!state.envelope) state.envelope = S.toEnvelope(state.samples, state.sampleRate, 760);
    var env = state.envelope;
    var peaks = env.peaks;
    var top = Math.max.apply(null, peaks);
    var floor = Math.min(env.noiseDb - 4, top - 40);
    var span = Math.max(6, top - floor);
    var barW = W / peaks.length;

    // threshold line
    var threshold = state.vad && state.vad.enterDb !== undefined ? state.vad.enterDb : floor + span * 0.38;
    var yThr = H - ((threshold - floor) / span) * H;

    // waveform bars
    peaks.forEach(function (db, i) {
      var h = Math.max(1.5, ((db - floor) / span) * (H - 8));
      var x = i * barW;
      var over = db >= threshold;
      ctx.fillStyle = over ? 'rgba(79,209,181,.78)' : 'rgba(90,120,146,.45)';
      ctx.fillRect(x, H - h, Math.max(1, barW * 0.72), h);
    });

    ctx.strokeStyle = 'rgba(255,182,72,.55)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, yThr);
    ctx.lineTo(W, yThr);
    ctx.stroke();
    ctx.setLineDash([]);

    // caption blocks along the top
    var total = state.duration || 1;
    state.cues.forEach(function (cue) {
      var x = (cue.start / total) * W;
      var w = Math.max(2, ((cue.end - cue.start) / total) * W);
      ctx.fillStyle = 'rgba(255,182,72,.85)';
      ctx.fillRect(x, 0, w - 1, 6);
    });

    // playhead
    var media = state.isVideo ? el.video : el.audio;
    if (media && media.duration) {
      var px = (media.currentTime / media.duration) * W;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(px - 1, 0, 2, H);
    }
  }

  /* ---- player ---------------------------------------------------------- */

  var rafId = null;

  function setUpPlayer() {
    var media = state.isVideo ? el.video : el.audio;
    el.video.hidden = !state.isVideo;
    el.audio.hidden = state.isVideo;
    el.stage.hidden = state.isVideo;
    if (state.url) {
      if (state.isVideo) el.video.src = state.url;
      else el.audio.src = state.url;
    }
    el.play.textContent = '▶';
    if (state.isVideo) { el.stage.hidden = true; }
    else { setStageFrame(); }
  }

  function setStageFrame() {
    var media = state.isVideo ? el.video : el.audio;
    var t = media.currentTime || 0;
    var total = state.duration || media.duration || 0;
    el.clock.textContent = fmt(t).replace(/\.\d+$/, '') + ' / ' + fmt(total).replace(/\.\d+$/, '');
    drawCaptions(t);
    drawStage();
  }

  /* The player's own picture: a mirrored waveform with the part that has played
   * filled in, so an audio file has something to look at while the captions run. */
  function drawStage() {
    var canvas = el.stage;
    if (!canvas || !state.samples || state.mode !== 'align') return;
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height;
    var media = state.isVideo ? el.video : el.audio;
    var total = state.duration || media.duration || 1;
    var t = media.currentTime || 0;

    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0a1218');
    g.addColorStop(0.5, '#0d1720');
    g.addColorStop(1, '#080f14');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(45,63,79,.35)';
    ctx.lineWidth = 1;
    for (var x = 0; x < W; x += W / 24) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }

    if (!state.envelope) state.envelope = S.toEnvelope(state.samples, state.sampleRate, 760);
    var peaks = state.envelope.peaks;
    var top = Math.max.apply(null, peaks);
    var floor = Math.min(state.envelope.noiseDb - 4, top - 40);
    var span = Math.max(6, top - floor);
    var mid = H * 0.52;
    var maxBar = H * 0.34;
    var barW = W / peaks.length;
    var playedX = (t / total) * W;

    peaks.forEach(function (db, i) {
      var frac = Math.max(0.01, (db - floor) / span);
      var h = Math.max(2, frac * maxBar);
      var x = i * barW;
      ctx.fillStyle = x <= playedX ? 'rgba(79,209,181,.95)' : 'rgba(90,120,146,.5)';
      ctx.fillRect(x, mid - h, Math.max(1, barW * 0.7), h * 2);
    });

    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillRect(playedX - 1, H * 0.1, 2, H * 0.8);
  }

  function tick() {
    var media = state.isVideo ? el.video : el.audio;
    setStageFrame();
    if (!media.paused) rafId = requestAnimationFrame(tick);
  }

  function drawCaptions(t) {
    var cue = null;
    for (var i = 0; i < state.cues.length; i++) {
      if (t >= state.cues[i].start - 0.02 && t < state.cues[i].end + 0.05) { cue = state.cues[i]; break; }
    }
    if (!cue) { el.captions.innerHTML = ''; return; }
    var lines = cue.lines && cue.lines.length ? cue.lines : [cue.text];
    var words = cue.words || [];
    var counts = lines.map(function (l) { return l.split(/\s+/).filter(Boolean).length; });
    var out = [], k = 0;
    for (var li = 0; li < lines.length; li++) {
      var parts = [];
      for (var wi = 0; wi < counts[li] && k < words.length + lines.length; wi++, k++) {
        var w = words[k];
        if (!w) { parts.push(escapeHtml(lines[li])); break; }
        var on = t >= w.start - 0.02 && t < w.end + 0.02;
        parts.push('<span class="w' + (on ? ' on' : '') + '">' + escapeHtml(w.text) + '</span>');
      }
      if (!parts.length) parts.push(escapeHtml(lines[li]));
      out.push('<span class="line">' + parts.join(' ') + '</span>');
    }
    el.captions.innerHTML = out.join('');
  }

  function togglePlay() {
    var media = state.isVideo ? el.video : el.audio;
    if (media.paused) { media.play(); el.play.textContent = '❚❚'; rafId = requestAnimationFrame(tick); }
    else { media.pause(); el.play.textContent = '▶'; if (rafId) cancelAnimationFrame(rafId); }
  }

  /* ---- export ---------------------------------------------------------- */

  function srtText() {
    return F.format(state.cues.map(function (c) {
      return { start: c.start, end: c.end, lines: c.lines || [c.text] };
    }));
  }

  function download(kind) {
    var text = kind === 'vtt'
      ? F.format(state.cues.map(function (c) { return { start: c.start, end: c.end, lines: c.lines || [c.text] }; }), { vtt: true })
      : srtText();
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    var base = state.file ? state.file.name.replace(/\.[^.]+$/, '') : 'captions';
    a.href = URL.createObjectURL(blob);
    a.download = base + '.' + kind;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---- wiring ---------------------------------------------------------- */

  el.drop.addEventListener('click', function () { el.file.click(); });
  el.drop.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.file.click(); }
  });
  el.file.addEventListener('change', function () {
    if (el.file.files && el.file.files[0]) setFile(el.file.files[0]);
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    el.drop.addEventListener(ev, function (e) { e.preventDefault(); el.drop.classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    el.drop.addEventListener(ev, function (e) { e.preventDefault(); el.drop.classList.remove('over'); });
  });
  el.drop.addEventListener('drop', function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) setFile(f);
  });

  el.script.addEventListener('input', refreshRunButton);
  el.run.addEventListener('click', build);
  el.fix.addEventListener('click', fix);
  el['mode-srt'].addEventListener('click', function () {
    var on = el['mode-srt'].getAttribute('aria-pressed') !== 'true';
    el['mode-srt'].setAttribute('aria-pressed', String(on));
    el['srt-input'].hidden = !on;
    el.run.textContent = on ? 'Build from a script' : 'Build captions';
  });
  el['run-srt'].addEventListener('click', checkSrt);
  el['load-messy'].addEventListener('click', function () {
    if (!window.MESSY_SRT) return;
    el['srt-text'].value = window.MESSY_SRT;
    checkSrt();
  });
  el['download-srt'].addEventListener('click', function () { download('srt'); });
  el['download-vtt'].addEventListener('click', function () { download('vtt'); });
  el.copy.addEventListener('click', function () {
    navigator.clipboard.writeText(srtText()).then(function () { el.copy.textContent = 'Copied'; });
  });
  el.play.addEventListener('click', togglePlay);
  el.screen.addEventListener('click', function (e) {
    if (e.target.closest('.screen-foot')) return;
    var media = state.isVideo ? el.video : el.audio;
    var rect = el.screen.getBoundingClientRect();
    var share = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    media.currentTime = share * (state.duration || media.duration || 0);
    setStageFrame();
  });
  el.video.addEventListener('loadedmetadata', setStageFrame);
  el.audio.addEventListener('loadedmetadata', setStageFrame);
  el.video.addEventListener('play', function () { el.play.textContent = '❚❚'; rafId = requestAnimationFrame(tick); });
  el.video.addEventListener('pause', function () { el.play.textContent = '▶'; });
  el.audio.addEventListener('ended', function () { el.play.textContent = '▶'; });

  el.sample.addEventListener('click', function () {
    if (!window.SAMPLE) return;
    el.script.value = window.SAMPLE.script;
    el['sample-credit'].textContent = window.SAMPLE.credit;
    el.lang.value = window.SAMPLE.profile || 'en';
    refreshRunButton();
    el['run-hint'].textContent = 'Loading the sample take…';
    fetch('assets/sample-clip.mp3').then(function (r) {
      if (!r.ok) throw new Error('sample missing');
      return r.arrayBuffer();
    }).then(function (ab) {
      var blob = new Blob([ab], { type: 'audio/mpeg' });
      var f = new File([blob], 'sample-clip.mp3', { type: 'audio/mpeg' });
      setFile(f);
    }).catch(function () {
      toast('The sample would not load from here. Choose a file instead — or open the page over http.');
    });
  });

  // Report the measured accuracy where the page explains the method.
  if (window.MEASUREMENT && el['measure-table']) {
    el['measure-table'].innerHTML = window.MEASUREMENT.map(function (row) {
      return card(row.value, row.label, row.sub, row.cls);
    }).join('');
  }

  refreshRunButton();
}());
