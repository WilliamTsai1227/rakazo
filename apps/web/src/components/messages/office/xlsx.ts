import { attr, child, children, descendants, numberAttr, OoxmlPackage, path, relId } from "./ooxml";

export const XLSX_MAX_ROWS = 1_000;
export const XLSX_MAX_COLUMNS = 60;

export type SheetCell = { text: string; numeric: boolean; bold: boolean };

export type Sheet = {
  name: string;
  /** Rows from the first row with content, each as wide as the widest row shown. */
  rows: SheetCell[][];
  /** Index of the first column shown (0 = A). */
  firstColumn: number;
  /** Row number of the first row shown (1-based). */
  firstRow: number;
  truncated: boolean;
};

const EMPTY: SheetCell = { text: "", numeric: false, bold: false };

/** Every text run in a string item, which may be plain (<t>) or rich (<r><t>). */
function itemText(element: Element | undefined): string {
  return descendants(element, "t")
    .filter((t) => t.parentElement?.localName !== "rPh")
    .map((t) => t.textContent ?? "")
    .join("");
}

export function columnIndex(reference: string): number {
  let index = 0;
  for (const char of reference.toUpperCase()) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) break;
    index = index * 26 + (code - 64);
  }
  return index - 1;
}

export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

type NumberStyle = { kind: "general" | "percent" | "date" | "fixed"; decimals: number };

const BUILTIN_FORMATS: Record<number, NumberStyle> = {
  1: { kind: "fixed", decimals: 0 },
  2: { kind: "fixed", decimals: 2 },
  3: { kind: "fixed", decimals: 0 },
  4: { kind: "fixed", decimals: 2 },
  9: { kind: "percent", decimals: 0 },
  10: { kind: "percent", decimals: 2 },
  14: { kind: "date", decimals: 0 },
  15: { kind: "date", decimals: 0 },
  16: { kind: "date", decimals: 0 },
  17: { kind: "date", decimals: 0 },
  22: { kind: "date", decimals: 0 },
};

export function numberStyle(formatCode: string): NumberStyle {
  // Quoted literals and colour or condition brackets say nothing about the number itself.
  const code = formatCode.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "").split(";")[0] ?? "";
  const decimals = code.match(/\.(0+)/)?.[1]?.length ?? 0;
  if (code.includes("%")) return { kind: "percent", decimals };
  if (/[dy]/i.test(code) || /m{1,4}[^0#]*d|d[^0#]*m/i.test(code))
    return { kind: "date", decimals: 0 };
  if (/[0#]/.test(code)) return { kind: "fixed", decimals };
  return { kind: "general", decimals: 0 };
}

function readStyles(pkg: OoxmlPackage, stylesPath: string | undefined) {
  const doc = stylesPath ? pkg.xml(stylesPath) : undefined;
  const custom = new Map<number, string>();
  for (const format of descendants(doc?.documentElement, "numFmt")) {
    const id = numberAttr(format, "numFmtId");
    const code = attr(format, "formatCode");
    if (id !== undefined && code) custom.set(id, code);
  }
  const fonts = children(path(doc?.documentElement, "fonts"), "font").map((font) =>
    Boolean(child(font, "b")),
  );
  return children(path(doc?.documentElement, "cellXfs"), "xf").map((xf) => {
    const id = numberAttr(xf, "numFmtId") ?? 0;
    const code = custom.get(id);
    return {
      number: code ? numberStyle(code) : (BUILTIN_FORMATS[id] ?? numberStyle("General")),
      bold: fonts[numberAttr(xf, "fontId") ?? 0] ?? false,
    };
  });
}

function excelDate(serial: number, date1904: boolean): string {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + Math.round(serial * 86_400_000));
  if (Number.isNaN(date.getTime())) return String(serial);
  const day = date.toISOString().slice(0, 10);
  const time = date.toISOString().slice(11, 16);
  return serial % 1 === 0 ? day : `${day} ${time}`;
}

export function formatNumber(
  value: number,
  style: NumberStyle,
  locale: string,
  date1904 = false,
): string {
  switch (style.kind) {
    case "percent":
      return `${(value * 100).toLocaleString(locale, {
        minimumFractionDigits: style.decimals,
        maximumFractionDigits: style.decimals,
      })}%`;
    case "date":
      return excelDate(value, date1904);
    case "fixed":
      return value.toLocaleString(locale, {
        minimumFractionDigits: style.decimals,
        maximumFractionDigits: style.decimals,
      });
    default:
      return value.toLocaleString(locale, { maximumFractionDigits: 10, useGrouping: false });
  }
}

/** The sheets of an .xlsx workbook as text grids, using each cell's saved value. */
export function readWorkbook(bytes: Uint8Array, locale = "en"): Sheet[] {
  const pkg = new OoxmlPackage(bytes);
  const workbookPath = "xl/workbook.xml";
  const workbook = pkg.xml(workbookPath);
  if (!workbook) throw new Error("Not a spreadsheet");
  const rels = pkg.rels(workbookPath);
  const date1904 = attr(path(workbook.documentElement, "workbookPr"), "date1904") === "1";
  let sharedPath: string | undefined;
  let stylesPath: string | undefined;
  for (const rel of rels.values()) {
    if (rel.type.endsWith("/sharedStrings")) sharedPath = rel.target;
    if (rel.type.endsWith("/styles")) stylesPath = rel.target;
  }
  const shared = children(sharedPath ? pkg.xml(sharedPath)?.documentElement : undefined, "si").map(
    (item) => itemText(item),
  );
  const styles = readStyles(pkg, stylesPath);

  return children(path(workbook.documentElement, "sheets"), "sheet").flatMap((sheet) => {
    const target = rels.get(relId(sheet) ?? "")?.target;
    const doc = target ? pkg.xml(target) : undefined;
    if (!doc) return [];
    const cells = new Map<number, Map<number, SheetCell>>();
    let minRow = Number.POSITIVE_INFINITY;
    let maxRow = -1;
    let minCol = Number.POSITIVE_INFINITY;
    let maxCol = -1;
    let truncated = false;
    let rowNumber = 0;
    for (const row of children(path(doc.documentElement, "sheetData"), "row")) {
      rowNumber = numberAttr(row, "r") ?? rowNumber + 1;
      let col = -1;
      for (const cell of children(row, "c")) {
        const reference = attr(cell, "r");
        col = reference ? columnIndex(reference) : col + 1;
        const style = styles[numberAttr(cell, "s") ?? 0];
        const type = attr(cell, "t") ?? "n";
        const raw = child(cell, "v")?.textContent ?? "";
        let text = raw;
        let numeric = false;
        if (type === "s") text = shared[Number(raw)] ?? "";
        else if (type === "inlineStr") text = itemText(child(cell, "is"));
        else if (type === "b") text = raw === "1" ? "TRUE" : "FALSE";
        else if (type === "n" && raw !== "") {
          const value = Number(raw);
          numeric = Number.isFinite(value) && style?.number.kind !== "date";
          text = Number.isFinite(value)
            ? formatNumber(value, style?.number ?? numberStyle("General"), locale, date1904)
            : raw;
        }
        if (text === "") continue;
        if (rowNumber > XLSX_MAX_ROWS || col >= XLSX_MAX_COLUMNS) {
          truncated = true;
          continue;
        }
        let line = cells.get(rowNumber);
        if (!line) {
          line = new Map();
          cells.set(rowNumber, line);
        }
        line.set(col, { text, numeric, bold: style?.bold ?? false });
        minRow = Math.min(minRow, rowNumber);
        maxRow = Math.max(maxRow, rowNumber);
        minCol = Math.min(minCol, col);
        maxCol = Math.max(maxCol, col);
      }
    }
    const name = attr(sheet, "name") ?? "";
    if (maxRow < 0) return [{ name, rows: [], firstColumn: 0, firstRow: 1, truncated }];
    // Leading empty columns stay so letters match Excel, unless the data starts far to the right.
    const firstColumn = minCol > 5 ? minCol : 0;
    const firstRow = minRow > 20 ? minRow : 1;
    const rows: SheetCell[][] = [];
    for (let r = firstRow; r <= maxRow; r += 1) {
      const line = cells.get(r);
      const values: SheetCell[] = [];
      for (let c = firstColumn; c <= maxCol; c += 1) values.push(line?.get(c) ?? EMPTY);
      rows.push(values);
    }
    return [{ name, rows, firstColumn, firstRow, truncated }];
  });
}
