// @vitest-environment jsdom

import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { OfficePreviewError, OoxmlPackage, resolvePartPath } from "./ooxml";
import { readPresentation } from "./pptx";
import { columnIndex, columnName, numberStyle, readWorkbook } from "./xlsx";

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function pack(parts: Record<string, string>) {
  return zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
}

function rels(entries: [id: string, type: string, target: string][]) {
  return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries
    .map(
      ([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;
}

describe("office package", () => {
  it("resolves relationship targets relative to their part", () => {
    expect(resolvePartPath("ppt/slides/", "../media/image1.png")).toBe("ppt/media/image1.png");
    expect(resolvePartPath("xl/", "/xl/worksheets/sheet1.xml")).toBe("xl/worksheets/sheet1.xml");
  });

  it("refuses a file that is not a zip", () => {
    expect(() => new OoxmlPackage(strToU8("not a zip"))).toThrow(OfficePreviewError);
  });
});

describe("xlsx", () => {
  it("names columns like Excel", () => {
    expect(columnIndex("AB12")).toBe(27);
    expect(columnName(27)).toBe("AB");
    expect(columnName(0)).toBe("A");
  });

  it("reads number formats from their codes", () => {
    expect(numberStyle("0.0%")).toEqual({ kind: "percent", decimals: 1 });
    expect(numberStyle("yyyy-mm-dd")).toEqual({ kind: "date", decimals: 0 });
    expect(numberStyle('#,##0.00 "USD"')).toEqual({ kind: "fixed", decimals: 2 });
  });

  it("reads shared strings, saved values and formats in sheet order", () => {
    const bytes = pack({
      "xl/workbook.xml": `<workbook xmlns:r="${R}"><sheets><sheet name="Second" sheetId="2" r:id="rId2"/><sheet name="First" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": rels([
        ["rId1", "worksheet", "worksheets/sheet1.xml"],
        ["rId2", "worksheet", "worksheets/sheet2.xml"],
        ["rId3", "sharedStrings", "sharedStrings.xml"],
        ["rId4", "styles", "styles.xml"],
      ]),
      "xl/sharedStrings.xml": `<sst><si><t>Name</t></si><si><r><t>Rich </t></r><r><t>text</t></r></si></sst>`,
      "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0.0%"/></numFmts><fonts><font/><font><b/></font></fonts><cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="164" fontId="0"/><xf numFmtId="0" fontId="1"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s" s="2"><v>0</v></c><c r="B1" s="1"><v>0.125</v></c></row><row r="3"><c r="B3" t="s"><v>1</v></c><c r="C3"><f>B1*2</f><v>0.25</v></c></row></sheetData></worksheet>`,
      "xl/worksheets/sheet2.xml": `<worksheet><sheetData/></worksheet>`,
    });
    const [second, first] = readWorkbook(bytes, "en");
    expect(second).toMatchObject({ name: "Second", rows: [] });
    expect(first?.name).toBe("First");
    expect(first?.rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ["Name", "12.5%", ""],
      ["", "", ""],
      ["", "Rich text", "0.25"],
    ]);
    expect(first?.rows[0]?.[0]).toMatchObject({ bold: true, numeric: false });
    expect(first?.rows[0]?.[1]).toMatchObject({ numeric: true });
  });
});

describe("pptx", () => {
  const master = `<p:sldMaster xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="1000"/><a:ext cx="5000" cy="3000"/></a:xfrm></p:spPr></p:sp>
  </p:spTree></p:cSld><p:txStyles><p:bodyStyle><a:lvl1pPr><a:buChar char="•"/><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle></p:txStyles></p:sldMaster>`;

  function deck(slide: string) {
    return pack({
      "ppt/presentation.xml": `<p:presentation xmlns:p="p" xmlns:r="${R}"><p:sldIdLst><p:sldId id="256" r:id="rId7"/></p:sldIdLst><p:sldSz cx="10000" cy="5000"/></p:presentation>`,
      "ppt/_rels/presentation.xml.rels": rels([["rId7", "slide", "slides/slide1.xml"]]),
      "ppt/slides/slide1.xml": slide,
      "ppt/slides/_rels/slide1.xml.rels": rels([
        ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
      ]),
      "ppt/slideLayouts/slideLayout1.xml": `<p:sldLayout xmlns:p="p"><p:cSld><p:spTree/></p:cSld></p:sldLayout>`,
      "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([
        ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
      ]),
      "ppt/slideMasters/slideMaster1.xml": master,
    });
  }

  it("places shapes as fractions of the slide with their own text and fill", () => {
    const { slides, aspect } = readPresentation(
      deck(`<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree>
        <p:sp><p:spPr><a:xfrm><a:off x="1000" y="500"/><a:ext cx="4000" cy="1000"/></a:xfrm><a:solidFill><a:srgbClr val="2255AA"/></a:solidFill></p:spPr>
        <p:txBody><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="3200" b="1"/><a:t>Revenue</a:t></a:r></a:p></p:txBody></p:sp>
      </p:spTree></p:cSld></p:sld>`),
    );
    expect(aspect).toBe(2);
    const [shape] = slides[0]?.elements ?? [];
    expect(shape).toMatchObject({
      kind: "shape",
      box: { x: 0.1, y: 0.1, w: 0.4, h: 0.2 },
      fill: "#2255AA",
      paragraphs: [{ align: "center", bullet: false, runs: [{ text: "Revenue", bold: true }] }],
    });
  });

  it("takes a placeholder's position, bullets and size from the master", () => {
    const { slides } = readPresentation(
      deck(`<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree>
        <p:sp><p:nvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>
        <p:txBody><a:p><a:r><a:t>Point</a:t></a:r></a:p><a:p><a:pPr><a:buNone/></a:pPr><a:r><a:t>Plain</a:t></a:r></a:p></p:txBody></p:sp>
      </p:spTree></p:cSld></p:sld>`),
    );
    const shape = slides[0]?.elements[0];
    expect(shape?.kind).toBe("shape");
    if (shape?.kind !== "shape") return;
    expect(shape.box).toEqual({ x: 0, y: 0.2, w: 0.5, h: 0.6 });
    expect(shape.paragraphs.map((p) => p.bullet)).toEqual([true, false]);
    // 28 pt on a slide 10000 EMU wide.
    expect(shape.paragraphs[0]?.runs[0]?.size).toBeCloseTo(28 / (10000 / 12700));
  });
});
