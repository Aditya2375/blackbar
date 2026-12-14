/*
 * Blackbar — verification pass.
 *
 * Takes the bytes Blackbar just produced, opens them again from scratch, and
 * checks the claims that matter:
 *   - is any text still extractable?
 *   - does any redacted value still appear in the file, as text or as UTF-16?
 *   - are the structural carriers gone (annotations, attachments, JavaScript)?
 */

(function () {
  'use strict';

  function latin1(bytes) {
    var out = '';
    var CHUNK = 8192;
    for (var i = 0; i < bytes.length; i += CHUNK) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
    }
    return out;
  }

  // PDF text strings are frequently written as UTF-16BE, so a plain ASCII
  // search is not enough to prove a value is gone.
  function utf16be(value) {
    var out = new Uint8Array(value.length * 2);
    for (var i = 0; i < value.length; i++) {
      var code = value.charCodeAt(i);
      out[i * 2] = (code >> 8) & 0xff;
      out[i * 2 + 1] = code & 0xff;
    }
    return out;
  }

  function indexOfBytes(haystack, needle) {
    if (!needle.length || needle.length > haystack.length) return -1;
    var first = needle[0];
    outer:
    for (var i = 0; i <= haystack.length - needle.length; i++) {
      if (haystack[i] !== first) continue;
      for (var j = 1; j < needle.length; j++) {
        if (haystack[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  function asciiBytes(value) {
    var out = new Uint8Array(value.length);
    for (var i = 0; i < value.length; i++) out[i] = value.charCodeAt(i) & 0xff;
    return out;
  }

  async function check(bytes, secrets, before) {
    var pdfjsLib = window.pdfjsLib;
    var doc = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
    var chars = 0;
    var annots = 0;
    var fields = 0;
    for (var p = 1; p <= doc.numPages; p++) {
      var page = await doc.getPage(p);
      var content = await page.getTextContent();
      for (var i = 0; i < content.items.length; i++) {
        chars += (content.items[i].str || '').length;
      }
      var list = await page.getAnnotations();
      for (var a = 0; a < list.length; a++) {
        if (list[a].subtype === 'Widget') fields += 1;
        else annots += 1;
      }
    }

    var info = {};
    try {
      var md = await doc.getMetadata();
      info = md.info || {};
    } catch (err) {
      info = {};
    }
    var metaKeys = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'];
    var metaLeft = metaKeys.filter(function (k) { return !!(info[k] && String(info[k]).trim()); });

    var atts = null;
    try {
      atts = await doc.getAttachments();
    } catch (err) {
      atts = null;
    }
    var attachCount = atts ? Object.keys(atts).length : 0;

    var raw = latin1(bytes);
    var hasJS = raw.indexOf('/JavaScript') >= 0 || raw.indexOf('/JS') >= 0;
    var hasEmbedded = raw.indexOf('/EmbeddedFile') >= 0;
    var hasAnnots = raw.indexOf('/Annots') >= 0;
    var hasFonts = raw.indexOf('/Font') >= 0;

    var unique = [];
    for (var s = 0; s < secrets.length; s++) {
      var value = secrets[s];
      if (value && value.length >= 4 && unique.indexOf(value) < 0) unique.push(value);
    }
    var survivors = [];
    for (var u = 0; u < unique.length; u++) {
      var ascii = asciiBytes(unique[u]);
      var wide = utf16be(unique[u]);
      if (indexOfBytes(bytes, ascii) >= 0 || indexOfBytes(bytes, wide) >= 0) {
        survivors.push(unique[u]);
      }
    }

    var checks = [];
    checks.push({
      ok: chars === 0,
      title: 'Text layer',
      detail: chars === 0
        ? '0 characters extractable, was ' + (before && before.chars ? before.chars : 0)
        : chars + ' characters are still extractable'
    });
    checks.push({
      ok: survivors.length === 0,
      title: 'Redacted values',
      detail: unique.length === 0
        ? 'nothing was marked for removal'
        : (unique.length - survivors.length) + ' of ' + unique.length +
          ' values absent from the file bytes' +
          (survivors.length ? ': still present ' + survivors.slice(0, 4).join(', ') : '')
    });
    checks.push({
      ok: metaLeft.length === 0,
      title: 'Metadata',
      detail: metaLeft.length === 0 ? 'no author, title, subject, keywords, creator or producer' : 'still set: ' + metaLeft.join(', ')
    });
    checks.push({
      ok: attachCount === 0 && !hasEmbedded,
      title: 'Attachments',
      detail: attachCount === 0 && !hasEmbedded ? 'none attached, no embedded file objects' : attachCount + ' attachment(s) left'
    });
    checks.push({
      ok: annots === 0 && fields === 0 && !hasAnnots,
      title: 'Annotations and form fields',
      detail: annots === 0 && fields === 0 && !hasAnnots ? 'none, no annotation objects' : annots + ' annotation(s), ' + fields + ' field(s) left'
    });
    checks.push({
      ok: !hasJS,
      title: 'Embedded JavaScript',
      detail: hasJS ? 'a script block is still in the file' : 'none'
    });
    checks.push({
      ok: !hasFonts,
      title: 'Fonts and text objects',
      detail: hasFonts ? 'font objects are still in the file' : 'no font objects, pages are images only'
    });

    var ok = checks.every(function (c) { return c.ok; });
    return {
      ok: ok,
      checks: checks,
      stats: {
        chars: chars,
        charsBefore: before && before.chars ? before.chars : 0,
        valuesChecked: unique.length,
        valuesFound: survivors.length,
        bytesAfter: bytes.length,
        bytesBefore: before && before.bytes ? before.bytes : 0,
        pages: doc.numPages
      }
    };
  }

  window.BB_VERIFY = { check: check };
})();
