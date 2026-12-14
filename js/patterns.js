/*
 * Blackbar — detection rules.
 *
 * This file is deliberately dependency free and DOM free: give it a line of
 * text, it gives back the spans it considers sensitive. Everything else in
 * Blackbar (the audit, the boxes, the export) reads its results, so the rules
 * can be changed or extended without touching the rest of the app.
 *
 * Detector contract:
 *   { id, label, severity, scan(text) -> [{ start, end, value }] }
 *
 *   id        short stable key, also used for the finding type
 *   label     what a person sees in the list
 *   severity  1 = worth a look, 2 = should be removed, 3 = remove before sharing
 *   scan      returns every match in the given string, offsets into it
 *
 * Writing a detector:
 *   1. add one entry to DETECTORS at the bottom of this file
 *   2. scan(text) returns [{ start, end, value }] for every match, in order
 *   3. matches(re, text) turns one global regex into that shape for you
 *   4. tests/patterns.test.html runs the rules; open it in a browser
 */

(function () {
  'use strict';

  // Digits only, so "4111 1111 1111 1111" and "4111-1111-1111-1111" compare equal.
  function digits(value) {
    return String(value).replace(/\D+/g, '');
  }

  // Luhn check: separates a real card number from any 16 digit string.
  function luhn(value) {
    var d = digits(value);
    if (d.length < 13 || d.length > 19) return false;
    var sum = 0;
    var double = false;
    for (var i = d.length - 1; i >= 0; i--) {
      var n = d.charCodeAt(i) - 48;
      if (double) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      double = !double;
    }
    return sum % 10 === 0;
  }

  function matches(re, text, keep) {
    var out = [];
    var m;
    re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      if (keep && !keep(m[0])) continue;
      out.push({ start: m.index, end: m.index + m[0].length, value: m[0] });
    }
    return out;
  }

  var DETECTORS = [
    {
      id: 'email',
      label: 'Email address',
      severity: 2,
      scan: function (text) {
        return matches(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, text);
      }
    },
    {
      id: 'phone',
      label: 'Phone number',
      severity: 2,
      scan: function (text) {
        var found = matches(/(?:\+\d{1,3}[\s.\-]?)?(?:\(\d{2,5}\)[\s.\-]?)?\d{3,5}[\s.\-]\d{3,5}(?:[\s.\-]\d{2,4})?/g, text, function (v) {
          var d = digits(v);
          return d.length >= 10 && d.length <= 15;
        });
        // A run of 10 to 13 digits with no separators at all.
        return found.concat(matches(/(?<!\d)\d{10,13}(?!\d)/g, text, function (v) {
          return !luhn(v);
        }));
      }
    },
    {
      id: 'card',
      label: 'Card number',
      severity: 3,
      scan: function (text) {
        return matches(/(?<!\d)(?:\d[ \-]?){12,18}\d(?!\d)/g, text, luhn);
      }
    },
    {
      id: 'aadhaar',
      label: 'Government ID (12 digits)',
      severity: 3,
      scan: function (text) {
        return matches(/(?<!\d)\d{4}\s?\d{4}\s?\d{4}(?!\d)/g, text, function (v) {
          return !luhn(v);
        });
      }
    },
    {
      id: 'pan',
      label: 'Tax ID (PAN)',
      severity: 3,
      scan: function (text) {
        return matches(/(?<![A-Z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Z0-9])/g, text);
      }
    },
    {
      id: 'ssn',
      label: 'National ID (SSN format)',
      severity: 3,
      scan: function (text) {
        return matches(/(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/g, text);
      }
    },
    {
      id: 'secret',
      label: 'API key or token',
      severity: 3,
      scan: function (text) {
        return matches(/(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9\-]{10,}|AKIA[0-9A-Z]{16}/g, text);
      }
    },
    {
      id: 'ipv4',
      label: 'IP address',
      severity: 1,
      scan: function (text) {
        return matches(/(?<!\d)(?:\d{1,3}\.){3}\d{1,3}(?!\d)/g, text, function (v) {
          return v.split('.').every(function (part) {
            var n = parseInt(part, 10);
            return n >= 0 && n <= 255;
          });
        });
      }
    },
    {
      id: 'recordid',
      label: 'Internal record ID',
      severity: 1,
      scan: function (text) {
        return matches(/\b(?:EMP|EID|UID|CUST|ACCT)[-\s]?\d{3,8}\b/g, text);
      }
    },
    {
      id: 'longhex',
      label: 'Long hex string',
      severity: 2,
      scan: function (text) {
        return matches(/(?<![A-Za-z0-9])[a-f0-9]{32,}(?![A-Za-z0-9])/g, text);
      }
    },
    {
      // ------------------------------------------------------------------
      // Not written yet. Fill in the body of scan() below so that the last
      // two checks in tests/patterns.test.html pass. Nothing else in this
      // file needs changing.
      // ------------------------------------------------------------------
      id: 'vehicleplate',
      label: 'Vehicle registration (India)',
      severity: 1,
      scan: function (text) {
        // Return [{ start, end, value }] for every registration number in
        // text. matches(/pattern/g, text) gives you the offsets for free.
        return [];
      }
    }
  ];

  // Overlapping detectors are common ("4111 1111 1111 1111" is also 16 digits
  // of phone-shaped text), so keep the highest severity and the longest span,
  // and never let two findings share characters.
  function scan(text) {
    var all = [];
    for (var i = 0; i < DETECTORS.length; i++) {
      var d = DETECTORS[i];
      var hits = d.scan(text) || [];
      for (var j = 0; j < hits.length; j++) {
        all.push({
          id: d.id,
          label: d.label,
          severity: d.severity,
          start: hits[j].start,
          end: hits[j].end,
          value: hits[j].value
        });
      }
    }
    all.sort(function (a, b) {
      if (a.start !== b.start) return a.start - b.start;
      if (b.severity !== a.severity) return b.severity - a.severity;
      return (b.end - b.start) - (a.end - a.start);
    });
    var kept = [];
    var reach = -1;
    for (var k = 0; k < all.length; k++) {
      if (all[k].start >= reach) {
        kept.push(all[k]);
        reach = all[k].end;
      }
    }
    return kept;
  }

  window.BB_PATTERNS = {
    version: '1.0.0',
    detectors: DETECTORS,
    scan: scan,
    luhn: luhn,
    digits: digits
  };
})();
