# Blackbar

Audit a PDF for what it is hiding, redact it for real, and prove the redaction by
re-reading the file you are about to share.

Live: **https://aditya2375.github.io/blackbar/**

## Why this exists

Redaction fails in the same way almost every time. Someone draws a black
rectangle over a name, exports the PDF, and sends it. The rectangle is drawn on
top of the text; the text is still in the file. Select all, copy, paste, or run
`pdftotext`, and the name comes back.

The same documents also carry things nobody looked at: the author name in the
metadata, a reviewer's sticky note with a phone number in it, an attached
handover file, a filled form field, and text set in white on a white page that
never appears on screen but is the first thing a text extraction returns.

Blackbar does three things about that, in one page, with no server.

## What it does

**1. Audit.** Reads the text layer of every page and reports what is in it:
email addresses, phone numbers, card numbers (Luhn checked), government ID
shapes, PAN and SSN formats, API keys and tokens, IP addresses, internal record
IDs, long hex strings. It also reports the document metadata, embedded files,
annotations, form values and any embedded JavaScript.

For every string it finds, it samples the pixels underneath and tells you
whether that string is actually visible. Text that renders as white on white
comes back as `invisible`.

**2. Redact.** Tick what has to go, or drag a box over anything the rules missed.
Blackbar then re-renders each page at 150, 200 or 300 dpi, paints the boxes into
the pixels, and assembles a brand new document from those images. No text
objects, no fonts, no annotations, no attachments, no metadata are carried
across, because none of them are copied in the first place.

**3. Verify.** The output is opened again from scratch and checked:

- characters still extractable from the text layer (the answer should be 0)
- every redacted value searched for in the file's bytes, as ASCII and as UTF-16BE
- `/Annots`, `/EmbeddedFile`, `/JavaScript` and `/Font` objects
- metadata fields that are still set

Each check is a line with a tick or a cross. If any check fails, the download
button stays disabled and the report says which one.

## Running it

No build step and nothing to install. Both libraries are vendored in `vendor/`.

```bash
git clone https://github.com/Aditya2375/blackbar.git
cd blackbar
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Serve it rather than opening the file
directly, because the PDF worker is loaded as a separate script.

Click **Load sample dossier** to see the whole flow on a synthetic document:
it carries an author name in its metadata, an attached handover file, a sticky
note with a phone number, and one line of white text with an email address in it.
`tools/make_sample.py` builds that file.

## How it is put together

| file | what it does |
| --- | --- |
| `js/patterns.js` | detection rules; pure functions, no DOM, no dependencies |
| `js/audit.js` | text extraction, line assembly, box placement, visibility sampling, metadata and structure |
| `js/redact.js` | rebuilds the document from rendered pages with pdf-lib |
| `js/verify.js` | re-opens the output and checks the claims |
| `js/app.js` | interface wiring |

`tests/patterns.test.html` runs assertions against the detection rules in the
browser. Open it after serving the folder.

Adding a rule is one object in `js/patterns.js`:

```js
{
  id: 'employee-id',
  label: 'Employee ID',
  severity: 2,                  // 1 worth a look, 2 should go, 3 remove before sharing
  scan: function (text) {
    return matches(/\bEMP-\d{6}\b/g, text);
  }
}
```

## What it does not do

Worth being straight about:

- **The output has no text layer.** That is the mechanism, not a side effect:
  characters that are not in the file cannot be extracted from it. The cost is
  that the output is not searchable or selectable, and is larger than the input
  (roughly 100 to 250 KB per page at 200 dpi).
- **It does not know that a name is a name.** The rules find shapes, not meaning.
  Names, addresses and free text have to be boxed by hand with **Draw box**.
- **A scanned PDF has no text layer to audit.** The rebuild still works, but the
  audit will only report metadata and structure.
- **It checks the artifact, not the world.** The verification proves what is in
  the file Blackbar produced. It cannot know whether the page image itself still
  shows something you meant to remove, which is why the boxes are drawn over the
  rendered page and not over an invisible coordinate grid.

## Licence

MIT. See `LICENSE`.
