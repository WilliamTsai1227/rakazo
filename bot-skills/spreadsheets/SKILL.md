---
name: spreadsheets
description: Build a clean, working Excel workbook (.xlsx) with real formulas, formatting and charts using xlsxwriter or openpyxl, check it with LibreOffice, then send it. Use whenever someone asks for a spreadsheet, an Excel file, a budget, a tracker, a financial model or a data export.
---

# Spreadsheets

A good workbook is correct first, readable second and pretty third. Build it, recalculate it, look
at it, then send it.

## 1. Choose the library

- **xlsxwriter** for new workbooks: best formatting, charts, conditional formats and tables.
- **openpyxl** only to read or edit an existing `.xlsx`.
- pandas is fine for shaping data, but write the final file with xlsxwriter
  (`pd.ExcelWriter(path, engine="xlsxwriter")`) so you can format it.

## 2. Structure

- One topic per sheet, named in plain words ("Inputs", "Monthly", "Summary"), not "Sheet1".
- For models: inputs on their own sheet or block, in a distinct fill color, so the person knows
  what to change. Everything else is calculated from them.
- Data as an Excel table (`worksheet.add_table`) with a header row, so it sorts and filters.
- A summary sheet first when the workbook has more than two sheets.

## 3. Formulas, not pasted numbers

- Totals, ratios, growth and lookups are formulas (`=SUM(B2:B13)`, `=B3/B2-1`), so the workbook
  keeps working when the person edits it. Hard-code only true inputs.
- Use absolute references (`$B$1`) for constants, and keep formulas consistent down a column.
- Avoid volatile or version-specific functions (`INDIRECT`, `OFFSET`, dynamic arrays) unless
  needed.

## 4. Formatting

- Number formats on every numeric column: thousands separators, fixed decimals, `0.0%` for
  percentages, currency where it is money, ISO dates (`yyyy-mm-dd`).
- Header row bold with a fill color, frozen (`freeze_panes(1, 0)`), autofilter on.
- Column widths set to fit the content (roughly the longest value + 2).
- Numbers right-aligned, text left-aligned. No merged cells inside data.
- Conditional formatting for what matters (negative values red, top values highlighted, data
  bars for magnitude). One or two rules, not a rainbow.
- Charts with `workbook.add_chart`: a title that states the takeaway, labelled axes, one accent
  color, placed beside the data, not on top of it.
- For CJK text set the font to `Noto Sans CJK TC` (or SC/JP/KR) on the formats that hold it.

## 5. Recalculate and check (required)

xlsxwriter stores formulas without results, so recalculate once and read the values back:

```bash
soffice --headless --convert-to xlsx --outdir out model.xlsx   # recalculated copy
soffice --headless --convert-to pdf --outdir out model.xlsx
pdftoppm -png -r 50 out/model.pdf out/sheet
```

Open `out/model.xlsx` with openpyxl (`data_only=True`) and check there are no `#REF!`, `#DIV/0!`,
`#NAME?` or `#VALUE!` errors and the totals make sense. Look at the page images for `####`
columns (too narrow) and unreadable charts. Fix and check again.

## 6. Send

Send the original `.xlsx` with `attach_file` (it opens with formulas in Excel, Numbers and Google
Sheets). In the message, say what each sheet is for and which cells the person should edit.
