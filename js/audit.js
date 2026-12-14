/*
 * Blackbar — audit pass.
 *
 * Reads a pdf.js document and reports everything that is worth knowing before
 * a PDF leaves your hands:
 *   - sensitive strings in the text layer, with the box each one occupies
 *   - whether a string is actually visible, by sampling the rendered pixels
 *   - document metadata, attachments, annotations, form values, JavaScript
 *
 * All boxes are in PDF user space (points, origin bottom left), which is the
 * space pdf.js converts from when it renders.
 */

(function () {
  'use strict';

  // Annotation subtypes that exist only to serve another annotation, or that
  // carry no content of their own. Their rectangles are meaningless.
  var ANNOT_SKIP = ['Popup', 'Link', 'Screen', 'Widget'];

  // Rough per-character width weights, normalised to the measured item width.
  // Good enough to place a box around a substring of a proportional font line.
  function charFractions(str) {
    var w = new Array(str.length);
    for (var i = 0; i < str.length; i++) {
      var c = str.charAt(i);
      var k = 1;
      if ('iIl.,:;\'!|`'.indexOf(c) >= 0) k = 0.42;
      else if (c === ' ') k = 0.5;
      else if ('fjrt()[]-/"'.indexOf(c) >= 0) k = 0.6;
      else if ('mwMW@%'.indexOf(c) >= 0) k = 1.45;
      else if (c >= 'A' && c <= 'Z') k = 1.15;
      w[i] = k;
    }
    var total = 0;
    for (var j = 0; j < w.length; j++) total += w[j];
    if (!total) total = 1;
    var cum = [0];
    for (var k2 = 0; k2 < w.length; k2++) cum.push(cum[k2] + w[k2] / total);
    return cum;
  }

  // Groups text items into visual lines. Each span keeps its own box so a
  // match can be placed precisely inside the line.
  function buildLines(items) {
    var clean = (items || []).filter(function (it) {
      return it && it.str && it.str.length && it.transform && it.transform.length === 6;
    });
    var sorted = clean.slice().sort(function (a, b) {
      var dy = b.transform[5] - a.transform[5];
      if (Math.abs(dy) > 0.01) return dy;
      return a.transform[4] - b.transform[4];
    });

    var rows = [];
    var current = null;
    for (var i = 0; i < sorted.length; i++) {
      var it = sorted[i];
      var h = Math.abs(it.height) || Math.abs(it.transform[3]) || 8;
      var y = it.transform[5];
      if (!current || Math.abs(current.y - y) > Math.max(2, h * 0.5)) {
        current = { y: y, items: [] };
        rows.push(current);
      }
      current.items.push(it);
    }

    var lines = [];
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      row.items.sort(function (a, b) { return a.transform[4] - b.transform[4]; });
      var text = '';
      var spans = [];
      var prev = null;
      for (var s = 0; s < row.items.length; s++) {
        var item = row.items[s];
        var x = item.transform[4];
        var w = Math.abs(item.width) || 0;
        var hh = Math.abs(item.height) || Math.abs(item.transform[3]) || 8;
        if (prev) {
          var gap = x - (prev.x + prev.w);
          if (gap > Math.max(0.6, hh * 0.18) && !/\s$/.test(text) && !/^\s/.test(item.str)) {
            text += ' ';
          }
        }
        var start = text.length;
        text += item.str;
        spans.push({ start: start, end: text.length, x: x, y: item.transform[5], w: w, h: hh, str: item.str });
        prev = { x: x, w: w };
      }
      if (text.trim().length) lines.push({ text: text, spans: spans });
    }
    return lines;
  }

  // Box for the characters between start and end of a line, in PDF space.
  function boxForRange(spans, start, end) {
    var box = null;
    for (var i = 0; i < spans.length; i++) {
      var s = spans[i];
      if (s.end <= start || s.start >= end) continue;
      var localStart = Math.max(start, s.start) - s.start;
      var localEnd = Math.min(end, s.end) - s.start;
      var fractions = charFractions(s.str);
      var fx0 = fractions[Math.min(localStart, fractions.length - 1)] || 0;
      var fx1 = fractions[Math.min(localEnd, fractions.length - 1)];
      if (fx1 === undefined) fx1 = 1;
      var x0 = s.x + s.w * fx0;
      var x1 = s.x + s.w * fx1;
      var y0 = s.y - s.h * 0.26;
      var y1 = s.y + s.h * 0.82;
      if (!box) box = { x0: x0, y0: y0, x1: x1, y1: y1 };
      else {
        box.x0 = Math.min(box.x0, x0);
        box.y0 = Math.min(box.y0, y0);
        box.x1 = Math.max(box.x1, x1);
        box.y1 = Math.max(box.y1, y1);
      }
    }
    if (!box) return null;
    return { x: box.x0, y: box.y0, w: Math.max(box.x1 - box.x0, 2), h: Math.max(box.y1 - box.y0, 4) };
  }

  // How much light the pixels under a box span. A box that covers white text
  // on a white page returns almost no range at all.
  function contrastOf(ctx, viewport, box) {
    var r = viewport.convertToViewportRectangle([box.x, box.y, box.x + box.w, box.y + box.h]);
    var x0 = Math.max(0, Math.floor(Math.min(r[0], r[2])) - 1);
    var x1 = Math.min(ctx.canvas.width, Math.ceil(Math.max(r[0], r[2])) + 1);
    var y0 = Math.max(0, Math.floor(Math.min(r[1], r[3])) - 1);
    var y1 = Math.min(ctx.canvas.height, Math.ceil(Math.max(r[1], r[3])) + 1);
    var w = x1 - x0;
    var h = y1 - y0;
    if (w < 1 || h < 1) return 255;
    var data;
    try {
      data = ctx.getImageData(x0, y0, w, h).data;
    } catch (err) {
      return 255;
    }
    var min = 255;
    var max = 0;
    for (var i = 0; i < data.length; i += 4) {
      var l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (l < min) min = l;
      if (l > max) max = l;
    }
    return max - min;
  }

  function clampBox(box, page) {
    if (!box) return null;
    var x0 = Math.max(0, Math.min(box.x, page.width));
    var y0 = Math.max(0, Math.min(box.y, page.height));
    var x1 = Math.max(0, Math.min(box.x + box.w, page.width));
    var y1 = Math.max(0, Math.min(box.y + box.h, page.height));
    if (x1 - x0 < 1 || y1 - y0 < 1) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function textOf(bytes) {
    if (!bytes) return '';
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch (err) {
      return '';
    }
  }

  function riskOf(findings) {
    var score = 0;
    for (var i = 0; i < findings.length; i++) {
      var f = findings[i];
      score += f.severity === 3 ? 14 : f.severity === 2 ? 7 : 3;
      if (f.hidden) score += 10;
      if (f.kind === 'attachment') score += 12;
      if (f.kind === 'field') score += 5;
      if (f.kind === 'annotation') score += 4;
      if (f.kind === 'meta') score += 3;
    }
    return Math.min(100, Math.round(score));
  }

  function labelForRisk(score) {
    if (score === 0) return 'clean';
    if (score < 20) return 'low risk';
    if (score < 45) return 'worth a look';
    if (score < 70) return 'high risk';
    return 'do not share as is';
  }

  async function run(pdfDoc, onProgress) {
    var findings = [];
    var pages = [];
    var counter = 0;
    var totalChars = 0;
    var metaFields = [];
    var attachments = [];
    var annotCount = 0;
    var fieldCount = 0;
    var jsCount = 0;
    var numPages = pdfDoc.numPages;

    function add(f) {
      counter += 1;
      f.id = 'f' + counter;
      if (f.box && f.page && pages[f.page - 1]) {
        f.box = clampBox(f.box, pages[f.page - 1]);
        if (!f.box) return null;
      }
      if (f.severity === undefined) f.severity = 2;
      if (f.enabled === undefined) f.enabled = f.structural ? true : f.severity >= 2;
      findings.push(f);
      return f;
    }

    for (var p = 1; p <= numPages; p++) {
      if (onProgress) onProgress(p, numPages);
      var page = await pdfDoc.getPage(p);
      var viewport = page.getViewport({ scale: 1 });
      pages.push({ index: p, width: viewport.width, height: viewport.height });

      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      await page.render({ canvasContext: ctx, viewport: viewport, annotationMode: 0 }).promise;

      // Annotations and form fields
      var annots = [];
      try {
        annots = await page.getAnnotations();
      } catch (err) {
        annots = [];
      }
      for (var a = 0; a < annots.length; a++) {
        var an = annots[a];
        if (an.subtype === 'Widget') {
          if (an.fieldValue) {
            fieldCount += 1;
            add({
              kind: 'field', structural: true, page: p, box: null, type: 'field',
              label: 'Form field value', value: (an.fieldName || 'field') + ' = ' + String(an.fieldValue),
              severity: 2, hidden: false
            });
          }
          continue;
        }
        if (ANNOT_SKIP.indexOf(an.subtype) >= 0) continue;
        annotCount += 1;
        var box = null;
        if (an.rect && an.rect.length === 4) {
          box = {
            x: Math.min(an.rect[0], an.rect[2]),
            y: Math.min(an.rect[1], an.rect[3]),
            w: Math.abs(an.rect[2] - an.rect[0]),
            h: Math.abs(an.rect[3] - an.rect[1])
          };
        }
        var note = [an.contents, an.title].filter(Boolean).join('  ·  ');
        add({
          kind: 'annotation', structural: true, page: p, box: box, type: 'annotation',
          label: 'Annotation (' + (an.subtype || 'note') + ')',
          value: note || '(empty annotation)',
          severity: 2, hidden: false
        });
        if (an.contents) {
          var noteHits = window.BB_PATTERNS.scan(an.contents);
          for (var nh = 0; nh < noteHits.length; nh++) {
            add({
              kind: 'text', page: p, box: box, type: noteHits[nh].id,
              label: noteHits[nh].label + ' in annotation',
              value: noteHits[nh].value, severity: noteHits[nh].severity, hidden: false
            });
          }
        }
      }

      // Text layer
      var content = await page.getTextContent();
      var lines = buildLines(content.items);
      for (var l = 0; l < lines.length; l++) {
        var line = lines[l];
        totalChars += line.text.length;
        var hits = window.BB_PATTERNS.scan(line.text);
        for (var h = 0; h < hits.length; h++) {
          var hit = hits[h];
          var hitBox = boxForRange(line.spans, hit.start, hit.end);
          if (!hitBox) continue;
          var range = contrastOf(ctx, viewport, hitBox);
          add({
            kind: 'text', page: p, box: hitBox, type: hit.id,
            label: hit.label, value: hit.value, severity: hit.severity,
            contrast: range, hidden: range < 14, faint: range >= 14 && range < 45
          });
        }
      }

      canvas.width = 0;
      canvas.height = 0;
    }

    // Metadata
    var info = {};
    var hasXMP = false;
    try {
      var md = await pdfDoc.getMetadata();
      info = md.info || {};
      hasXMP = !!(md.metadata && md.metadata.getAll && Object.keys(md.metadata.getAll() || {}).length);
    } catch (err) {
      info = {};
    }
    var metaKeys = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate'];
    for (var m = 0; m < metaKeys.length; m++) {
      var key = metaKeys[m];
      var value = info[key];
      if (!value) continue;
      metaFields.push({ key: key, value: String(value) });
      var weight = (key === 'Author' || key === 'Title' || key === 'Subject' || key === 'Keywords') ? 2 : 1;
      add({
        kind: 'meta', structural: true, page: null, box: null, type: 'meta',
        label: 'Metadata · ' + key, value: String(value), severity: weight, hidden: false
      });
      var metaHits = window.BB_PATTERNS.scan(String(value));
      for (var mh = 0; mh < metaHits.length; mh++) {
        add({
          kind: 'meta', structural: true, page: null, box: null, type: metaHits[mh].id,
          label: metaHits[mh].label + ' in metadata', value: metaHits[mh].value,
          severity: metaHits[mh].severity, hidden: false
        });
      }
    }
    if (hasXMP) {
      add({
        kind: 'meta', structural: true, page: null, box: null, type: 'meta',
        label: 'Metadata · XMP packet', value: 'XMP metadata block present', severity: 1, hidden: false
      });
    }

    // Attachments
    try {
      var atts = await pdfDoc.getAttachments();
      var names = atts ? Object.keys(atts) : [];
      for (var at = 0; at < names.length; at++) {
        var entry = atts[names[at]] || {};
        var body = textOf(entry.content);
        attachments.push({ name: entry.filename || names[at], bytes: entry.content ? entry.content.length : 0 });
        add({
          kind: 'attachment', structural: true, page: null, box: null, type: 'attachment',
          label: 'Embedded file', value: (entry.filename || names[at]) + '  (' + (entry.content ? entry.content.length : 0) + ' bytes)',
          severity: 3, hidden: false
        });
        if (body) {
          var attHits = window.BB_PATTERNS.scan(body);
          for (var ah = 0; ah < attHits.length; ah++) {
            add({
              kind: 'attachment', structural: true, page: null, box: null, type: attHits[ah].id,
              label: attHits[ah].label + ' inside attachment', value: attHits[ah].value,
              severity: attHits[ah].severity, hidden: false
            });
          }
        }
      }
    } catch (err) {
      attachments = [];
    }

    // JavaScript
    try {
      if (typeof pdfDoc.getJSActions === 'function') {
        var actions = await pdfDoc.getJSActions();
        jsCount = actions ? Object.keys(actions).length : 0;
      } else if (typeof pdfDoc.getJavaScript === 'function') {
        var js = await pdfDoc.getJavaScript();
        jsCount = js ? js.length : 0;
      }
      if (jsCount) {
        add({
          kind: 'js', structural: true, page: null, box: null, type: 'js',
          label: 'Embedded JavaScript', value: jsCount + ' script block(s) in the document',
          severity: 3, hidden: false
        });
      }
    } catch (err) {
      jsCount = 0;
    }

    // Worst first inside each group: something nobody can see is worse than
    // something everyone can.
    findings.sort(function (x, y) {
      if (!!x.structural !== !!y.structural) return x.structural ? 1 : -1;
      if (!!x.hidden !== !!y.hidden) return x.hidden ? -1 : 1;
      if (x.severity !== y.severity) return y.severity - x.severity;
      return (x.page || 0) - (y.page || 0);
    });

    var score = riskOf(findings);

    return {
      findings: findings,
      pages: pages,
      numPages: numPages,
      metaFields: metaFields,
      attachments: attachments,
      annotCount: annotCount,
      fieldCount: fieldCount,
      jsCount: jsCount,
      totalChars: totalChars,
      score: score,
      scoreLabel: labelForRisk(score)
    };
  }

  window.BB_AUDIT = { run: run, buildLines: buildLines, boxForRange: boxForRange };
})();
