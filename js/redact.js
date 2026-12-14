/*
 * Blackbar — rebuild pass.
 *
 * Every page is re-rendered at the chosen resolution, the redaction boxes are
 * painted into the pixels, and a brand new document is assembled from those
 * images with pdf-lib. Nothing from the original file is carried across: no
 * text objects, no fonts, no annotations, no attachments, no metadata.
 */

(function () {
  'use strict';

  var PAD = 1.5; // points of bleed around every box

  async function rebuild(pdfDoc, boxesByPage, opts, onProgress) {
    var PDFDocument = window.PDFLib.PDFDocument;
    var dpi = (opts && opts.dpi) || 200;
    var quality = (opts && opts.quality) || 0.9;
    var scale = dpi / 72;
    var out = await PDFDocument.create();
    var pageCount = pdfDoc.numPages;

    for (var p = 1; p <= pageCount; p++) {
      if (onProgress) onProgress(p, pageCount);
      var page = await pdfDoc.getPage(p);
      var viewport = page.getViewport({ scale: scale });
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // annotationMode 0 keeps annotation icons out of the pixels we keep.
      await page.render({ canvasContext: ctx, viewport: viewport, annotationMode: 0 }).promise;

      var boxes = boxesByPage[p] || [];
      ctx.fillStyle = '#000000';
      for (var b = 0; b < boxes.length; b++) {
        var box = boxes[b];
        var r = viewport.convertToViewportRectangle([
          box.x - PAD,
          box.y - PAD,
          box.x + box.w + PAD,
          box.y + box.h + PAD
        ]);
        var x = Math.min(r[0], r[2]);
        var y = Math.min(r[1], r[3]);
        var w = Math.abs(r[2] - r[0]);
        var h = Math.abs(r[3] - r[1]);
        ctx.fillRect(x, y, w, h);
      }

      var blob = await new Promise(function (resolve) {
        canvas.toBlob(resolve, 'image/jpeg', quality);
      });
      var bytes = new Uint8Array(await blob.arrayBuffer());
      var image = await out.embedJpg(bytes);

      var base = page.getViewport({ scale: 1 });
      var newPage = out.addPage([base.width, base.height]);
      newPage.drawImage(image, { x: 0, y: 0, width: base.width, height: base.height });

      canvas.width = 0;
      canvas.height = 0;
    }

    // An empty document identity on purpose.
    out.setTitle('');
    out.setAuthor('');
    out.setSubject('');
    out.setKeywords([]);
    out.setProducer('');
    out.setCreator('');
    out.setCreationDate(new Date());
    out.setModificationDate(new Date());

    return await out.save({ useObjectStreams: true, addDefaultPage: false });
  }

  window.BB_REDACT = { rebuild: rebuild };
})();
