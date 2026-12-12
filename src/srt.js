/* Syllable — subtitle files in and out.
 *
 * Reads SRT (and WebVTT, which is close enough) so an existing caption file can
 * be checked, and writes both back out with the usual timestamp format.
 */
(function (root) {
  'use strict';

  function pad(n, width) {
    var s = String(Math.floor(Math.abs(n)));
    while (s.length < (width || 2)) s = '0' + s;
    return s;
  }

  function stamp(sec, sep) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var ms = Math.round(sec * 1000);
    var h = Math.floor(ms / 3600000);
    var m = Math.floor((ms % 3600000) / 60000);
    var s = Math.floor((ms % 60000) / 1000);
    var r = ms % 1000;
    return pad(h) + ':' + pad(m) + ':' + pad(s) + (sep || ',') + pad(r, 3);
  }

  function format(cues, options) {
    var opts = options || {};
    var sep = opts.vtt ? '.' : ',';
    var out = opts.vtt ? ['WEBVTT', ''] : [];
    cues.forEach(function (cue, i) {
      if (!opts.vtt) out.push(String(i + 1));
      out.push(stamp(cue.start, sep) + ' --> ' + stamp(cue.end, sep));
      var lines = cue.lines && cue.lines.length ? cue.lines : [cue.text || ''];
      lines.forEach(function (l) { out.push(l); });
      out.push('');
    });
    return out.join('\n');
  }

  function parseTime(text) {
    var m = String(text).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
    if (!m) return null;
    var h = m[1] ? parseInt(m[1], 10) : 0;
    return h * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4].padEnd(3, '0'), 10) / 1000;
  }

  function parse(text) {
    var cleaned = String(text || '').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    var blocks = cleaned.split(/\n{2,}/);
    var cues = [];
    blocks.forEach(function (block) {
      var lines = block.split('\n').filter(function (l, idx) {
        return !(idx === 0 && /^WEBVTT/.test(l));
      });
      if (!lines.length) return;
      var timeIndex = -1;
      for (var i = 0; i < lines.length; i++) {
        if (lines[i].indexOf('-->') > -1) { timeIndex = i; break; }
      }
      if (timeIndex < 0) return;
      var parts = lines[timeIndex].split('-->');
      var start = parseTime(parts[0]);
      var end = parseTime((parts[1] || '').split(/\s+/).filter(Boolean)[0] || '');
      if (start === null || end === null) return;
      var body = lines.slice(timeIndex + 1).map(function (l) {
        return l.replace(/<[^>]+>/g, '').trim();
      }).filter(function (l) { return l.length > 0; });
      if (!body.length) return;
      cues.push({
        start: start,
        end: Math.max(start + 0.05, end),
        lines: body,
        text: body.join(' ')
      });
    });
    cues.sort(function (a, b) { return a.start - b.start; });
    return cues;
  }

  root.SyllableSRT = { format: format, parse: parse, stamp: stamp, parseTime: parseTime };
}(typeof globalThis !== 'undefined' ? globalThis : this));
