---
name: word-documents
description: Write a well-formatted Word document (.docx) such as a report, proposal, letter, memo or contract draft with python-docx, render it with LibreOffice to check the pages, then send it. Use whenever someone asks for a Word file, a .docx, or a formal document to download.
---

# Word documents

Write the content first, build the file with styles, look at the rendered pages, then send it.

## 1. Content first

- Draft the full text in Markdown before touching python-docx. Get the structure right: a clear
  title, a one-paragraph summary at the top for anything over two pages, then sections.
- Headings say what the section concludes, not just its topic.
- Write in the language the person wrote in. Match the register: a letter is not a report.

## 2. Build with styles, not manual formatting

Use the built-in styles so the document has a working outline, navigation pane and table of
contents in Word:

- `doc.add_heading(text, level=1..3)` for headings, `doc.add_paragraph(text, style="List Bullet")`
  or `"List Number"` for lists. Never fake headings with bold body text or lists with "•".
- Set the look once on the styles, at the top of the script:
  - Body (`Normal`): 11 pt, line spacing 1.15, 6 pt after each paragraph.
  - Font: `Noto Sans CJK TC` (or SC/JP/KR) when the text has CJK characters; set it on both the
    Latin and East Asian slots (`rFonts` `w:eastAsia`), otherwise CJK falls back to a random font.
    For Latin-only text use `Liberation Serif` for formal documents or `Liberation Sans` for
    business ones.
  - Headings: one accent color, bold, 16/13/11 pt, with space before them.
- Page: A4 for most of the world, Letter for the US. 2.5 cm (1 in) margins.
- Add page numbers in the footer, and a header with the document title on documents over three
  pages.

## 3. Tables, figures and details

- Tables: a header row (bold, shaded), consistent column widths, numbers right-aligned, a thin
  grid or only horizontal rules. Mark the header row to repeat on each page.
- Figures: make charts with matplotlib (same font and accent color, 200 dpi), insert with
  `doc.add_picture(path, width=Cm(15))`, and add a caption under each.
- A table of contents for documents with more than five headings: insert a TOC field and tell the
  person to right-click → Update Field in Word if it shows empty.
- For contracts and letters: date, parties or recipient block, numbered clauses, signature lines.

## 4. Render and check (required)

```bash
soffice --headless --convert-to pdf --outdir out report.docx
pdftoppm -png -r 50 out/report.pdf out/page
```

Look at every page image and fix: headings stranded at the bottom of a page (set
`keep_with_next`), tables split badly, images overflowing the margin, missing glyphs (wrong font),
empty pages, and inconsistent spacing. Render again after fixing.

## 5. Send

Send the `.docx` with `attach_file`, plus the PDF when the person wants to read rather than edit.
Summarise the document in two lines and offer one concrete revision.
