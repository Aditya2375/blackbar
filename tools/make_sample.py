#!/usr/bin/env python3
"""Builds assets/sample-dossier.pdf, the synthetic document Blackbar's demo uses.

Every name, address and number in it is invented. The point of the file is to
carry the things a real document carries without anyone noticing: author
metadata, an attached file, a sticky note, and a line of white text on a white
page.

    python3 tools/make_sample.py
"""

import fitz  # PyMuPDF

OUT = "assets/sample-dossier.pdf"

INK = (0.09, 0.10, 0.12)
GREY = (0.42, 0.45, 0.49)
RULE = (0.78, 0.80, 0.83)


def header(page, right):
    page.insert_text((56, 54), "NORTHLINE LOGISTICS", fontname="hebo", fontsize=8.5, color=GREY)
    page.insert_text((page.rect.width - 56 - fitz.get_text_length(right, fontname="helv", fontsize=8.5), 54),
                     right, fontname="helv", fontsize=8.5, color=GREY)
    page.draw_line(fitz.Point(56, 64), fitz.Point(page.rect.width - 56, 64), color=RULE, width=0.7)


def footer(page, label):
    page.draw_line(fitz.Point(56, page.rect.height - 58), fitz.Point(page.rect.width - 56, page.rect.height - 58),
                   color=RULE, width=0.7)
    page.insert_text((56, page.rect.height - 42), label, fontname="helv", fontsize=7.5, color=GREY)
    page.insert_text((page.rect.width - 56 - 22, page.rect.height - 42), str(page.number + 1),
                     fontname="helv", fontsize=7.5, color=GREY)


def para(page, y, lines, size=9.5, leading=14.5, font="helv", color=INK):
    for line in lines:
        page.insert_text((56, y), line, fontname=font, fontsize=size, color=color)
        y += leading
    return y


def build():
    doc = fitz.open()

    # ---------------- page 1 ----------------
    p1 = doc.new_page(width=595, height=842)
    header(p1, "INTERNAL  ·  CONFIDENTIAL")

    p1.insert_text((56, 116), "Incident Review", fontname="hebo", fontsize=24, color=INK)
    p1.insert_text((56, 140), "IR-2291  ·  customer data exposure during batch 44-C", fontname="helv", fontsize=11, color=GREY)
    p1.draw_line(fitz.Point(56, 158), fitz.Point(539, 158), color=INK, width=1.2)

    y = 186
    p1.insert_text((56, y), "Opened 2026-12-02  ·  Owner: Rhea Menon  ·  Status: contained",
                   fontname="helv", fontsize=8.5, color=GREY)

    y = 226
    p1.insert_text((56, y), "Summary", fontname="hebo", fontsize=10.5, color=INK)
    y = para(p1, y + 20, [
        "During the night run of batch 44-C the reconciliation job wrote the customer export",
        "to a shared bucket. The object stayed reachable for 41 minutes before it was withdrawn.",
        "",
        "Reported by Arjun Iyer (arjun.iyer@example.org, +91 98450 11234) at 02:14, after the",
        "alerting rule fired twice in a row.",
    ])

    y += 18
    p1.insert_text((56, y), "Contact for this review", fontname="hebo", fontsize=10.5, color=INK)
    y = para(p1, y + 20, [
        "Rhea Menon  ·  rhea.menon@example.com  ·  +91 99001 22334",
    ])

    y += 18
    p1.insert_text((56, y), "Affected records (sample)", fontname="hebo", fontsize=10.5, color=INK)
    y = para(p1, y + 22, [
        "EMP-2041     R. Menon       card 4111 1111 1111 1111",
        "EMP-2042     A. Iyer        Aadhaar 4321 8765 2210",
        "EMP-2043     S. Kulkarni    PAN ABCDE1234F",
    ], size=9, leading=16)

    y += 20
    p1.insert_text((56, y), "Handling", fontname="hebo", fontsize=10.5, color=INK)
    para(p1, y + 20, [
        "1.  Object withdrawn at 02:55, verified by two people.",
        "2.  Access logs pulled for the bucket, kept for the review.",
        "3.  Vendor ticket raised, reference VL-88213.",
        "4.  Draft note circulated to the on-call rota.",
    ], size=9.5, leading=16)

    footer(p1, "Northline Logistics  ·  internal incident review  ·  page 1 of 2")

    # ---------------- page 2 ----------------
    p2 = doc.new_page(width=595, height=842)
    header(p2, "INTERNAL  ·  CONFIDENTIAL")

    p2.insert_text((56, 116), "Appendix A — systems touched", fontname="hebo", fontsize=15, color=INK)

    y = 150
    for host, ip in [("recon-worker-02", "10.42.7.19"),
                     ("export-bucket", "10.42.9.4"),
                     ("nightly-scheduler", "10.42.7.2")]:
        p2.insert_text((56, y), host, fontname="cour", fontsize=9, color=INK)
        p2.insert_text((220, y), ip, fontname="cour", fontsize=9, color=INK)
        y += 17

    y += 22
    p2.insert_text((56, y), "Checks run", fontname="hebo", fontsize=10.5, color=INK)
    y = para(p2, y + 20, [
        "Object ACL reviewed, no public grant found after withdrawal.",
        "Batch log retained for 30 days.",
        "Retry behaviour to be raised with the vendor.",
    ])

    y += 18
    p2.insert_text((56, y), "Draft notes", fontname="hebo", fontsize=10.5, color=INK)
    para(p2, y + 20, [
        "The line below does not print. It is here so the reviewer keeps the",
        "escalation path in the file rather than in a separate message.",
    ], color=GREY)

    # White text on a white page: invisible on screen, plain as day to anyone
    # who extracts the text layer.
    p2.insert_text((56, y + 74),
                   "Escalate to Priya Raghavan  priya.raghavan@example.com  +91 98860 44127",
                   fontname="helv", fontsize=9, color=(1, 1, 1))

    y = 640
    p2.insert_text((56, y), "Prepared by R. Menon  ·  Northline Logistics  ·  2026-12-03",
                   fontname="helv", fontsize=8.5, color=GREY)

    # A sticky note: reviewers leave phone numbers in these all the time.
    note = p2.add_text_annot(fitz.Point(430, 300), "+91 99001 22334, call before publishing")
    note.set_info(title="R. Menon", content="+91 99001 22334, call before publishing")

    footer(p2, "Northline Logistics  ·  internal incident review  ·  page 2 of 2")

    doc.set_metadata({
        "title": "IR-2291 incident review",
        "author": "R. Menon",
        "subject": "Internal incident review, batch 44-C",
        "keywords": "incident, reconciliation, customer data",
        "creator": "Writer 7.2",
        "producer": "Writer 7.2 PDF export",
        "creationDate": "D:20261203091500+05'30'",
        "modDate": "D:20261203104200+05'30'",
    })

    doc.embfile_add(
        "handover.txt",
        b"bucket ops note\nservice account: svc-recon\nkey: sk_live_4f9c2b7e1a9d2c\n",
        filename="handover.txt",
        ufilename="handover.txt",
        desc="on-call handover",
    )

    doc.save(OUT, garbage=3, deflate=True)
    print("wrote", OUT)


if __name__ == "__main__":
    build()
