---
name: slide-decks
description: Make a professional presentation (.pptx) with python-pptx, render it with LibreOffice to check every slide, fix layout problems, then send it. Use whenever someone asks for slides, a deck, a presentation, a pitch or a PPT.
---

# Slide decks

Build the deck in code, look at every slide as an image, fix what is wrong, then send it. Never
send a deck you have not looked at.

## 1. Plan before code

Write a short outline first: the audience, the one message of the deck, and one line per slide.

- One idea per slide. The slide title states the takeaway as a sentence ("Revenue grew 40% after
  the price change"), not a topic label ("Revenue").
- 8–15 slides for most requests. Title slide, a short agenda only for decks over 10 slides, the
  content, and a closing slide with the ask or next steps.
- Write the slides in the language the person wrote in.

## 2. Design system

Pick these once and reuse them on every slide. Put them in constants at the top of the script.

- **Size**: 16:9, `prs.slide_width = Inches(13.333)`, `prs.slide_height = Inches(7.5)`.
- **Colors**: one dark text color, one background, one accent, and one muted gray. Use the accent
  for one thing per slide: the key number, the highlighted bar, the active step.
- **Fonts**: one font family. For Chinese, Japanese or Korean text use `Noto Sans CJK TC` (or SC,
  JP, KR to match); otherwise `Liberation Sans` or `DejaVu Sans`. These are installed; other fonts
  fall back and break the layout.
- **Type scale**: title 36–40 pt bold, subtitle or key number 24–28 pt, body 16–20 pt, captions
  12–14 pt. Never below 12 pt.
- **Grid**: 0.6 in margins on every side. Align everything to the same left edge.

## 3. Layouts that look designed

Use `prs.slide_layouts[6]` (blank) and place every shape yourself; the default placeholders look
generic. Vary the layout from slide to slide:

- **Big number**: one huge figure (60–96 pt, accent color) with a one-line explanation.
- **Two columns**: text on the left, a chart or image on the right.
- **Three cards**: three rounded rectangles with an icon-like shape, a short heading and 1–2 lines.
- **Timeline / process**: 3–5 steps connected by a line or chevrons.
- **Chart**: build charts with matplotlib (transparent background, same fonts and colors, no
  chart junk, direct labels instead of a legend where possible), save as PNG at 200 dpi, insert
  with `add_picture`. For data the person may edit, use a native chart
  (`slide.shapes.add_chart`) instead.
- **Quote / statement**: one sentence, large, lots of white space.
- **Table**: at most 6 rows × 5 columns; header row in the accent color; numbers right-aligned.

Rules that keep it clean:

- At most 6 bullets per slide and about 12 words per bullet. If there is more, split the slide or
  move detail to the speaker notes (`slide.notes_slide.notes_text_frame.text`).
- Leave white space. A third of the slide empty is fine.
- Images and AI-generated pictures (`generate_image`) only where they carry meaning, cropped to
  fill their box, never stretched.
- No clip-art, no WordArt, no gradients on text, no drop shadows on everything.

## 4. Render and check (required)

```bash
soffice --headless --convert-to pdf --outdir out deck.pptx
pdftoppm -png -r 60 out/deck.pdf out/slide
```

Open every `out/slide-*.png` and check:

- Text overflowing its box or the slide, or overlapping other shapes.
- Text too small to read, or lines that wrap into a lonely last word.
- Misaligned left edges and uneven gaps.
- Missing glyphs (boxes instead of characters) means a wrong font.
- Charts readable at slide size.

Fix the script and render again until every slide passes. Shorten text rather than shrinking it.
Set `text_frame.word_wrap = True` and size boxes for the text; do not rely on auto-fit, which
LibreOffice and PowerPoint apply differently.

## 5. Send

Send the `.pptx` with `attach_file`. Also send the PDF when the person may not have PowerPoint.
In the message, give a two-line summary of the deck and offer one concrete revision.
