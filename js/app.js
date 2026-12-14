/*
 * Blackbar — application wiring.
 * Load a PDF, audit it, mark what has to go, rebuild it, verify the result.
 */

(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var state = {
    pdfDoc: null,
    fileName: '',
    fileBytes: null,
    audit: null,
    page: 1,
    zoom: 1,
    fitScale: 1,
    renderToken: 0,
    drawing: false,
    drag: null,
    manualBoxes: {},
    outputBytes: null,
    outputDoc: null,
    viewMode: 'source',
    verify: null,
    dpi: 200
  };

  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  /* ---------------- small helpers ---------------- */

  function fmtBytes(n) {
    if (!n) return '0 B';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function toast(message) {
    var el = document.createElement('div');
    el.textContent = message;
    el.style.cssText = 'position:fixed;left:50%;bottom:38px;transform:translateX(-50%);background:#1b2027;border:1px solid #3a424c;color:#d9dde3;font:11px/1.4 ui-monospace,monospace;letter-spacing:.06em;padding:10px 16px;z-index:99;text-transform:uppercase';
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 3600);
  }

  /* ---------------- loading ---------------- */

  async function loadBytes(bytes, fileName) {
    state.fileBytes = bytes;
    state.fileName = fileName;
    state.manualBoxes = {};
    state.outputBytes = null;
    state.outputDoc = null;
    state.viewMode = 'source';
    state.verify = null;
    state.page = 1;
    $('cardVerify').hidden = true;
    $('docName').textContent = fileName;
    $('dropzone').hidden = true;
    $('workspace').hidden = false;

    state.pdfDoc = await window.pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
    $('pageTotal').textContent = state.pdfDoc.numPages;
    $('docMeta').textContent = state.pdfDoc.numPages + ' page' + (state.pdfDoc.numPages === 1 ? '' : 's') + ' · ' + fmtBytes(bytes.length);
    $('findings').innerHTML = '<div class="empty-note">Reading the file…</div>';
    $('auditState').textContent = 'reading…';

    await renderPage(1);
    await runAudit();
  }

  async function runAudit() {
    var result = await window.BB_AUDIT.run(state.pdfDoc, function (p, total) {
      $('auditState').textContent = 'page ' + p + ' of ' + total;
    });
    state.audit = result;
    $('auditState').textContent = result.findings.length + ' item' + (result.findings.length === 1 ? '' : 's');
    renderRisk();
    renderFindings();
    document.querySelector('.inspector').scrollTop = 0;
    renderPage(state.page);
    $('btnRedact').disabled = result.findings.length === 0 && Object.keys(state.manualBoxes).length === 0;
  }

  function activeDoc() {
    return state.viewMode === 'output' && state.outputDoc ? state.outputDoc : state.pdfDoc;
  }

  /* ---------------- rendering ---------------- */

  async function renderPage(n) {
    var doc = activeDoc();
    if (!doc) return;
    n = Math.min(Math.max(1, n), doc.numPages);
    state.page = n;
    $('pageNow').textContent = n;
    $('pageLoading').hidden = false;

    var page = await doc.getPage(n);
    var base = page.getViewport({ scale: 1 });
    var availableW = $('canvasWrap').clientWidth - 48;
    var availableH = $('canvasWrap').clientHeight - 44;
    state.fitScale = Math.min(2, Math.max(0.35, Math.min(availableW / base.width, availableH / base.height)));
    var scale = state.fitScale * state.zoom;
    var viewport = page.getViewport({ scale: scale });

    var canvas = $('pageCanvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    canvas.style.width = Math.ceil(viewport.width) + 'px';
    canvas.style.height = Math.ceil(viewport.height) + 'px';
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    var token = ++state.renderToken;
    await page.render({ canvasContext: ctx, viewport: viewport }).promise;
    if (token !== state.renderToken) return;

    $('overlay').style.width = canvas.style.width;
    $('overlay').style.height = canvas.style.height;
    $('pageLoading').hidden = true;
    state.viewport = viewport;
    drawBoxes();
    updateFoot();
  }

  function updateFoot() {
    if (!state.audit) return;
    var onPage = state.audit.findings.filter(function (f) { return f.page === state.page; }).length;
    var manual = (state.manualBoxes[state.page] || []).length;
    if (state.viewMode === 'output') {
      $('viewerFoot').innerHTML = '<span>rebuilt file · ' + fmtBytes(state.outputBytes ? state.outputBytes.length : 0) + ' · boxes burned in</span><span>no text layer</span>';
      return;
    }
    $('viewerFoot').innerHTML =
      '<span>' + Math.round((state.viewport ? state.viewport.width : 0)) + ' × ' +
      Math.round((state.viewport ? state.viewport.height : 0)) + ' px on screen</span>' +
      '<span>' + onPage + ' finding' + (onPage === 1 ? '' : 's') + ' on this page · ' + manual + ' manual box' + (manual === 1 ? '' : 'es') + '</span>';
  }

  function drawBoxes() {
    var overlay = $('overlay');
    overlay.innerHTML = '';
    if (!state.audit || !state.viewport || state.viewMode === 'output') return;
    var vp = state.viewport;

    function place(box, cls, tag) {
      var r = vp.convertToViewportRectangle([box.x, box.y, box.x + box.w, box.y + box.h]);
      var el = document.createElement('div');
      el.className = 'box ' + (cls || '');
      el.style.left = Math.min(r[0], r[2]) + 'px';
      el.style.top = Math.min(r[1], r[3]) + 'px';
      el.style.width = Math.abs(r[2] - r[0]) + 'px';
      el.style.height = Math.abs(r[3] - r[1]) + 'px';
      if (tag) {
        var chip = document.createElement('span');
        chip.className = 'box-tag';
        chip.textContent = tag;
        el.appendChild(chip);
      }
      overlay.appendChild(el);
      return el;
    }

    state.audit.findings.forEach(function (f) {
      if (f.page !== state.page || !f.box || !f.enabled) return;
      var el = place(f.box, f.hidden ? 'hidden-hit' : '', f.hidden ? 'invisible text' : '');
      el.dataset.findingId = f.id;
      el.title = f.label + ': ' + f.value;
    });
    (state.manualBoxes[state.page] || []).forEach(function (b) {
      place(b, 'manual');
    });
  }

  /* ---------------- findings list ---------------- */

  function renderRisk() {
    var a = state.audit;
    $('riskNum').textContent = a.score;
    $('riskLabel').textContent = a.scoreLabel;
    $('riskBar').style.width = a.score + '%';
    $('riskBar').style.background = a.score >= 70 ? '#ff5f56' : a.score >= 45 ? '#f0b429' : a.score >= 20 ? '#e0d24a' : '#3ecf8e';
    var bits = [];
    var textHits = a.findings.filter(function (f) { return f.kind === 'text'; }).length;
    var hiddenHits = a.findings.filter(function (f) { return f.hidden; }).length;
    if (textHits) bits.push(textHits + ' in the text');
    if (hiddenHits) bits.push(hiddenHits + ' invisible');
    if (a.metaFields.length) bits.push(a.metaFields.length + ' metadata fields');
    if (a.attachments.length) bits.push(a.attachments.length + ' attached file(s)');
    if (a.annotCount) bits.push(a.annotCount + ' annotation(s)');
    if (a.fieldCount) bits.push(a.fieldCount + ' form value(s)');
    if (!bits.length) bits.push('nothing found');
    $('riskSub').textContent = bits.join(' · ');
  }

  function renderFindings() {
    var a = state.audit;
    var host = $('findings');
    host.innerHTML = '';
    if (!a.findings.length) {
      host.innerHTML = '<div class="empty-note">No sensitive strings, metadata, attachments or annotations found. The file still carries whatever the page shows, so read it before you share it.</div>';
      return;
    }

    var groups = [
      { key: 'text', title: 'In the text layer' },
      { key: 'structural', title: 'Travelling with the file' }
    ];

    groups.forEach(function (group) {
      var rows = a.findings.filter(function (f) {
        return group.key === 'text' ? (f.kind === 'text') : !!f.structural;
      });
      if (!rows.length) return;
      var head = document.createElement('div');
      head.className = 'group-head';
      head.innerHTML = '<span>' + group.title + '</span><span>' + rows.length + '</span>';
      host.appendChild(head);

      rows.forEach(function (f) {
        var row = document.createElement('div');
        row.className = 'finding' + (f.enabled ? '' : ' off');
        row.dataset.findingId = f.id;

        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!f.enabled;
        cb.addEventListener('change', function () {
          f.enabled = cb.checked;
          row.classList.toggle('off', !cb.checked);
          drawBoxes();
          syncRedactButton();
        });

        var main = document.createElement('div');
        var val = document.createElement('div');
        val.className = 'val';
        var where = f.page ? '<span class="pg">p' + f.page + ' · </span>' : '<span class="pg">file · </span>';
        val.innerHTML = where + escapeHtml(f.value);
        var sub = document.createElement('div');
        sub.className = 'sub';
        sub.textContent = f.label;
        main.appendChild(val);
        main.appendChild(sub);

        var flag = document.createElement('div');
        if (f.hidden) {
          flag.className = 'flag hidden';
          flag.textContent = 'invisible';
        } else if (f.structural) {
          flag.className = 'flag structural';
          flag.textContent = 'removed';
        } else if (f.faint) {
          flag.className = 'flag medium';
          flag.textContent = 'faint';
        } else if (f.severity >= 3) {
          flag.className = 'flag hidden';
          flag.textContent = 'high';
        } else if (f.severity === 2) {
          flag.className = 'flag medium';
          flag.textContent = 'medium';
        } else {
          flag.className = 'flag';
          flag.textContent = 'low';
          flag.style.color = '#5d6570';
          flag.style.borderColor = '#242a31';
        }

        row.appendChild(cb);
        row.appendChild(main);
        row.appendChild(flag);

        // Clicking the row jumps to the page; only the checkbox itself toggles
        // the finding, which is why this is a div and not a label.
        row.addEventListener('click', function (ev) {
          if (ev.target === cb) return;
          if (!f.page) return;
          if (f.page !== state.page) renderPage(f.page).then(flash.bind(null, f.id));
          else flash(f.id);
        });

        host.appendChild(row);
      });
    });
  }

  function flash(findingId) {
    var el = $('overlay').querySelector('[data-finding-id="' + findingId + '"]');
    if (!el) return;
    el.classList.add('flash');
    setTimeout(function () { el.classList.remove('flash'); }, 950);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function syncRedactButton() {
    var on = state.audit ? state.audit.findings.filter(function (f) { return f.enabled && f.kind === 'text'; }).length : 0;
    var manual = Object.keys(state.manualBoxes).reduce(function (n, k) { return n + state.manualBoxes[k].length; }, 0);
    $('btnRedact').disabled = on + manual === 0;
  }

  /* ---------------- manual boxes ---------------- */

  function overlayPoint(ev) {
    var rect = $('overlay').getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  function toPdfBox(x0, y0, x1, y1) {
    var vp = state.viewport;
    var r = vp.convertToViewportRectangle([0, 0, 1, 1]); // not used, keeps intent clear
    // Convert viewport coordinates back to PDF space.
    var p0 = vp.convertToPdfPoint(Math.min(x0, x1), Math.max(y0, y1));
    var p1 = vp.convertToPdfPoint(Math.max(x0, x1), Math.min(y0, y1));
    return {
      x: Math.min(p0[0], p1[0]),
      y: Math.min(p0[1], p1[1]),
      w: Math.abs(p1[0] - p0[0]),
      h: Math.abs(p1[1] - p0[1])
    };
  }

  function bindOverlay() {
    var overlay = $('overlay');

    overlay.addEventListener('mousedown', function (ev) {
      if (!state.drawing || ev.button !== 0) return;
      ev.preventDefault();
      var start = overlayPoint(ev);
      state.drag = start;
      var ghost = document.createElement('div');
      ghost.className = 'box drawing';
      overlay.appendChild(ghost);
      state.dragEl = ghost;

      function move(e) {
        var now = overlayPoint(e);
        ghost.style.left = Math.min(start.x, now.x) + 'px';
        ghost.style.top = Math.min(start.y, now.y) + 'px';
        ghost.style.width = Math.abs(now.x - start.x) + 'px';
        ghost.style.height = Math.abs(now.y - start.y) + 'px';
      }
      function up(e) {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        var now = overlayPoint(e);
        ghost.remove();
        state.dragEl = null;
        state.drag = null;
        if (Math.abs(now.x - start.x) < 6 || Math.abs(now.y - start.y) < 6) return;
        var box = toPdfBox(start.x, start.y, now.x, now.y);
        if (!state.manualBoxes[state.page]) state.manualBoxes[state.page] = [];
        state.manualBoxes[state.page].push(box);
        drawBoxes();
        updateFoot();
        syncRedactButton();
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  }

  /* ---------------- export and verify ---------------- */

  function collectBoxes() {
    var boxes = {};
    var secrets = [];
    state.audit.findings.forEach(function (f) {
      if (!f.enabled) return;
      if (f.value) secrets.push(f.value);
      if (!f.box) return;
      if (!boxes[f.page]) boxes[f.page] = [];
      boxes[f.page].push(f.box);
    });
    Object.keys(state.manualBoxes).forEach(function (page) {
      var n = parseInt(page, 10);
      if (!boxes[n]) boxes[n] = [];
      boxes[n] = boxes[n].concat(state.manualBoxes[n]);
    });
    return { boxes: boxes, secrets: secrets };
  }

  async function doRedact() {
    var payload = collectBoxes();
    var boxCount = Object.keys(payload.boxes).reduce(function (n, k) { return n + payload.boxes[k].length; }, 0);
    if (!boxCount) { toast('mark something first'); return; }

    $('btnRedact').disabled = true;
    $('progress').hidden = false;
    $('progressBar').style.width = '0%';
    $('progressText').textContent = 'rebuilding';
    $('cardVerify').hidden = true;
    state.outputBytes = null;
    state.verify = null;

    try {
      var bytes = await window.BB_REDACT.rebuild(state.pdfDoc, payload.boxes, { dpi: state.dpi, quality: 0.9 }, function (p, total) {
        var pct = Math.round((p / total) * 80);
        $('progressBar').style.width = pct + '%';
        $('progressText').textContent = 'rebuilding page ' + p + ' of ' + total;
      });

      $('progressBar').style.width = '84%';
      $('progressText').textContent = 're-reading the output';

      var result = await window.BB_VERIFY.check(bytes, payload.secrets, {
        chars: state.audit.totalChars,
        bytes: state.fileBytes.length
      });

      state.outputBytes = bytes;
      state.verify = result;
      $('progressBar').style.width = '100%';
      $('progressText').textContent = result.ok ? 'verified' : 'checks failed';
      setTimeout(function () { $('progress').hidden = true; }, 900);
      renderVerify();
    } catch (err) {
      $('progress').hidden = true;
      toast('rebuild failed: ' + err.message);
      console.error(err);
    }
    $('btnRedact').disabled = false;
  }

  function renderVerify() {
    var result = state.verify;
    var host = $('verifyRows');
    host.innerHTML = '';

    var verdict = document.createElement('div');
    verdict.className = 'verdict ' + (result.ok ? 'ok' : 'bad');
    verdict.innerHTML = '<span>' + (result.ok ? 'verified clean' : 'checks failed') + '</span><span>' +
      result.checks.filter(function (c) { return c.ok; }).length + '/' + result.checks.length + '</span>';
    host.appendChild(verdict);

    result.checks.forEach(function (c) {
      var row = document.createElement('div');
      row.className = 'vrow ' + (c.ok ? 'pass' : 'fail');
      row.innerHTML = '<div class="tick">' + (c.ok ? '✓' : '✗') + '</div>' +
        '<div class="txt"><b>' + escapeHtml(c.title) + '</b><br><span class="mono">' + escapeHtml(c.detail) + '</span></div>';
      host.appendChild(row);
    });

    var stats = document.createElement('div');
    stats.className = 'vrow pass';
    stats.innerHTML = '<div class="tick">·</div><div class="txt"><b>Output</b><br><span class="mono">' +
      fmtBytes(result.stats.bytesAfter) + ' from ' + fmtBytes(result.stats.bytesBefore) + ' · ' +
      result.stats.pages + ' page' + (result.stats.pages === 1 ? '' : 's') + ' at ' + state.dpi + ' dpi</span></div>';
    host.appendChild(stats);

    $('verifyState').textContent = result.ok ? 'pass' : 'fail';
    $('verifyState').style.color = result.ok ? '#3ecf8e' : '#ff5f56';
    $('cardVerify').hidden = false;
    $('cardVerify').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    $('btnDownload').disabled = !result.ok;
    $('btnShowOutput').disabled = !result.ok;
    $('btnReport').disabled = !result.ok;
  }

  async function setViewMode(mode) {
    if (mode === 'output') {
      if (!state.outputBytes) return;
      if (!state.outputDoc) {
        state.outputDoc = await window.pdfjsLib.getDocument({ data: state.outputBytes.slice(0) }).promise;
      }
      state.viewMode = 'output';
    } else {
      state.viewMode = 'source';
    }
    $('btnShowOutput').textContent = state.viewMode === 'output' ? 'Show original' : 'Show rebuilt file';
    $('btnShowOutput').setAttribute('aria-pressed', String(state.viewMode === 'output'));
    drawBoxes();
    await renderPage(state.page);
  }

  function download(name, bytes, type) {
    var blob = new Blob([bytes], { type: type || 'application/pdf' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function reportText() {
    var a = state.audit;
    var v = state.verify;
    var lines = [];
    lines.push('BLACKBAR VERIFICATION REPORT');
    lines.push('generated  ' + new Date().toISOString());
    lines.push('source     ' + state.fileName + ' (' + fmtBytes(state.fileBytes.length) + ', ' + a.numPages + ' pages)');
    lines.push('output     ' + fmtBytes(v.stats.bytesAfter) + ' at ' + state.dpi + ' dpi');
    lines.push('');
    lines.push('RESULT: ' + (v.ok ? 'PASS' : 'FAIL') + ' (' + v.checks.filter(function (c) { return c.ok; }).length + '/' + v.checks.length + ' checks)');
    lines.push('');
    v.checks.forEach(function (c) {
      lines.push((c.ok ? '[ok]   ' : '[FAIL] ') + c.title + ': ' + c.detail);
    });
    lines.push('');
    lines.push('REMOVED FROM THE FILE');
    var removed = a.findings.filter(function (f) { return f.enabled; });
    removed.forEach(function (f) {
      lines.push('  ' + (f.page ? 'p' + f.page : 'file') + '  ' + f.label + ': ' + f.value + (f.hidden ? '  [invisible on the page]' : ''));
    });
    lines.push('');
    lines.push('Blackbar ran locally in the browser. The source file was never uploaded.');
    return new TextEncoder().encode(lines.join('\n'));
  }

  /* ---------------- events ---------------- */

  function bind() {
    $('btnChoose').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      file.arrayBuffer().then(function (buf) { loadBytes(new Uint8Array(buf), file.name); });
    });

    $('btnSample').addEventListener('click', function () {
      fetch('assets/sample-dossier.pdf')
        .then(function (r) { return r.arrayBuffer(); })
        .then(function (buf) { loadBytes(new Uint8Array(buf), 'sample-dossier.pdf'); })
        .catch(function () { toast('sample file missing'); });
    });

    var dz = $('dropzone');
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('dragover'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('dragover'); });
    });
    dz.addEventListener('drop', function (e) {
      var file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      file.arrayBuffer().then(function (buf) { loadBytes(new Uint8Array(buf), file.name); });
    });

    $('btnPrev').addEventListener('click', function () { renderPage(state.page - 1); });
    $('btnNext').addEventListener('click', function () { renderPage(state.page + 1); });
    $('zoom').addEventListener('change', function (ev) {
      state.zoom = parseFloat(ev.target.value);
      renderPage(state.page);
    });

    $('btnDraw').addEventListener('click', function () {
      state.drawing = !state.drawing;
      $('btnDraw').setAttribute('aria-pressed', String(state.drawing));
      $('overlay').classList.toggle('idle', !state.drawing);
      if (state.drawing) toast('drag on the page to box an area');
    });

    $('btnUndo').addEventListener('click', function () {
      var list = state.manualBoxes[state.page] || [];
      if (!list.length) { toast('no manual box on this page'); return; }
      list.pop();
      drawBoxes();
      updateFoot();
      syncRedactButton();
    });

    $('btnClearBoxes').addEventListener('click', function () {
      state.manualBoxes = {};
      drawBoxes();
      updateFoot();
      syncRedactButton();
    });

    $('btnAllOn').addEventListener('click', function () {
      state.audit.findings.forEach(function (f) { f.enabled = true; });
      renderFindings();
      drawBoxes();
      syncRedactButton();
    });

    $('btnAllOff').addEventListener('click', function () {
      state.audit.findings.forEach(function (f) { f.enabled = false; });
      renderFindings();
      drawBoxes();
      syncRedactButton();
    });

    $('dpi').addEventListener('change', function (ev) { state.dpi = parseInt(ev.target.value, 10); });

    $('btnRedact').addEventListener('click', doRedact);

    $('btnShowOutput').addEventListener('click', function () {
      setViewMode(state.viewMode === 'output' ? 'source' : 'output');
    });

    $('btnDownload').addEventListener('click', function () {
      if (!state.outputBytes) return;
      var base = state.fileName.replace(/\.pdf$/i, '');
      download(base + '-redacted.pdf', state.outputBytes);
    });

    $('btnReport').addEventListener('click', function () {
      var base = state.fileName.replace(/\.pdf$/i, '');
      download(base + '-verification.txt', reportText(), 'text/plain');
    });

    $('btnNew').addEventListener('click', function () {
      state.pdfDoc = null;
      state.audit = null;
      $('workspace').hidden = true;
      $('dropzone').hidden = false;
      $('fileInput').value = '';
    });

    document.addEventListener('keydown', function (ev) {
      if (!state.pdfDoc) return;
      if (ev.key === 'ArrowLeft') renderPage(state.page - 1);
      if (ev.key === 'ArrowRight') renderPage(state.page + 1);
    });

    window.addEventListener('resize', function () {
      if (state.pdfDoc) renderPage(state.page);
    });

    bindOverlay();
  }

  bind();

  // Exposed for the automated checks in tests/ and for anyone poking at the
  // page from the console. It is the same object the interface uses.
  window.BB_APP = { state: state, renderPage: renderPage, loadBytes: loadBytes };
})();
