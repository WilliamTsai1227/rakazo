import {
  attr,
  child,
  children,
  descendants,
  imageDataUrl,
  numberAttr,
  OoxmlPackage,
  path,
  relId,
} from "./ooxml";

export const PPTX_MAX_SLIDES = 200;

/** A box in slide coordinates, as fractions of the slide's width and height. */
export type Box = { x: number; y: number; w: number; h: number };

export type TextRun = {
  text: string;
  /** Font size as a fraction of the slide width, so text scales with the slide. */
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color?: string;
};

export type Paragraph = {
  runs: TextRun[];
  align: "left" | "center" | "right" | "justify";
  bullet: boolean;
  level: number;
};

export type SlideElement =
  | {
      kind: "shape";
      box: Box;
      fill?: string;
      border?: string;
      round: "none" | "rounded" | "ellipse";
      anchor: "top" | "middle" | "bottom";
      paragraphs: Paragraph[];
    }
  | { kind: "image"; box: Box; src: string }
  | { kind: "table"; box: Box; rows: string[][] }
  | { kind: "placeholder"; box: Box; label: "chart" | "media" };

export type Slide = { background?: string; elements: SlideElement[] };

export type Presentation = { aspect: number; slides: Slide[]; truncated: boolean };

const EMU_PER_POINT = 12_700;
const HEX = /^[0-9a-f]{6}$/i;

type Theme = Map<string, string>;
type Transform = (box: { x: number; y: number; w: number; h: number }) => {
  x: number;
  y: number;
  w: number;
  h: number;
};

const SCHEME_ALIASES: Record<string, string> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };

function readTheme(pkg: OoxmlPackage, masterPath: string): Theme {
  const theme: Theme = new Map();
  for (const rel of pkg.rels(masterPath).values()) {
    if (!rel.type.endsWith("/theme")) continue;
    const scheme = descendants(pkg.xml(rel.target)?.documentElement, "clrScheme")[0];
    for (const entry of Array.from(scheme?.children ?? [])) {
      const value = attr(child(entry, "srgbClr"), "val") ?? attr(child(entry, "sysClr"), "lastClr");
      if (value && HEX.test(value)) theme.set(entry.localName, value);
    }
  }
  return theme;
}

/** A solid colour from an a:solidFill (or similar) parent, as #rrggbb. */
function color(parent: Element | undefined, theme: Theme): string | undefined {
  const srgb = attr(child(parent, "srgbClr"), "val");
  if (srgb && HEX.test(srgb)) return `#${srgb}`;
  const scheme = attr(child(parent, "schemeClr"), "val");
  if (scheme) {
    const value = theme.get(SCHEME_ALIASES[scheme] ?? scheme);
    if (value) return `#${value}`;
  }
  return undefined;
}

function solidFill(parent: Element | undefined, theme: Theme): string | undefined {
  return color(child(parent, "solidFill"), theme);
}

type Placeholder = { type: string; idx: string };

function placeholderOf(shape: Element): Placeholder | undefined {
  const ph = descendants(child(shape, "nvSpPr") ?? child(shape, "nvPicPr"), "ph")[0];
  if (!ph) return undefined;
  return { type: attr(ph, "type") ?? "body", idx: attr(ph, "idx") ?? "" };
}

/** Placeholders of a layout or master, by type and by index, for shapes that inherit position. */
function placeholderMap(doc: Document | undefined) {
  const byKey = new Map<string, Element>();
  for (const shape of descendants(doc?.documentElement, "sp")) {
    const ph = placeholderOf(shape);
    if (!ph) continue;
    if (ph.idx) byKey.set(`idx:${ph.idx}`, shape);
    if (!byKey.has(`type:${ph.type}`)) byKey.set(`type:${ph.type}`, shape);
  }
  return byKey;
}

function findPlaceholder(map: Map<string, Element>, ph: Placeholder) {
  const type = ph.type === "ctrTitle" ? "title" : ph.type;
  return (
    (ph.idx ? map.get(`idx:${ph.idx}`) : undefined) ??
    map.get(`type:${ph.type}`) ??
    map.get(`type:${type}`)
  );
}

function xfrmOf(shape: Element | undefined): Element | undefined {
  return path(shape, "spPr", "xfrm") ?? path(shape, "xfrm") ?? path(shape, "grpSpPr", "xfrm");
}

function rawBox(xfrm: Element | undefined) {
  const off = child(xfrm, "off");
  const ext = child(xfrm, "ext");
  const x = numberAttr(off, "x");
  const y = numberAttr(off, "y");
  const w = numberAttr(ext, "cx");
  const h = numberAttr(ext, "cy");
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
  return { x, y, w, h };
}

type Context = {
  pkg: OoxmlPackage;
  theme: Theme;
  rels: ReturnType<OoxmlPackage["rels"]>;
  layout: Map<string, Element>;
  master: Map<string, Element>;
  textStyles: Element | undefined;
  slideWidth: number;
  slideHeight: number;
};

function inherited(shape: Element, context: Context): Element[] {
  const ph = placeholderOf(shape);
  if (!ph) return [];
  return [findPlaceholder(context.layout, ph), findPlaceholder(context.master, ph)].filter(
    (item): item is Element => item !== undefined,
  );
}

function defaultSize(shape: Element): number {
  const type = placeholderOf(shape)?.type;
  if (type === "title" || type === "ctrTitle") return 44;
  if (type === "subTitle" || type === "body") return 28;
  return 18;
}

/** The master's default text style for this shape: title, body placeholder, or anything else. */
function masterTextStyle(shape: Element, context: Context): Element | undefined {
  const type = placeholderOf(shape)?.type;
  const name =
    type === "title" || type === "ctrTitle"
      ? "titleStyle"
      : type && type !== "dt" && type !== "ftr" && type !== "sldNum"
        ? "bodyStyle"
        : "otherStyle";
  return child(context.textStyles, name);
}

/**
 * Paragraph properties a level inherits, nearest first: the placeholder's list style on the layout
 * and master, then the master's text style.
 */
function levelChain(shape: Element, sources: Element[], context: Context, level: number) {
  const name = `lvl${level + 1}pPr`;
  return [
    child(path(shape, "txBody", "lstStyle"), name),
    ...sources.map((source) => child(path(source, "txBody", "lstStyle"), name)),
    child(masterTextStyle(shape, context), name),
  ].filter((item): item is Element => item !== undefined);
}

function hasBullet(props: Element | undefined, chain: Element[]): boolean {
  for (const item of [props, ...chain]) {
    if (child(item, "buNone")) return false;
    if (child(item, "buChar") || child(item, "buAutoNum")) return true;
  }
  return false;
}

function paragraphs(shape: Element, sources: Element[], context: Context): Paragraph[] {
  const body = child(shape, "txBody");
  if (!body) return [];
  const widthPoints = context.slideWidth / EMU_PER_POINT;
  return children(body, "p").map((p) => {
    const props = child(p, "pPr");
    const level = Math.min(numberAttr(props, "lvl") ?? 0, 8);
    const chain = levelChain(shape, sources, context, level);
    // Sizes and colours missing on a run come from the nearest inherited level that sets them.
    const defaults = chain.map((item) => child(item, "defRPr"));
    const inheritedSize = defaults.map((item) => numberAttr(item, "sz")).find(Boolean);
    const inheritedColor = defaults.map((item) => solidFill(item, context.theme)).find(Boolean);
    const align = attr(props, "algn") ?? chain.map((item) => attr(item, "algn")).find(Boolean);
    const endSize = numberAttr(child(p, "endParaRPr"), "sz");
    const fallbackSize = endSize ?? inheritedSize ?? defaultSize(shape) * 100;
    const runs: TextRun[] = [];
    for (const node of Array.from(p.children)) {
      if (node.localName !== "r" && node.localName !== "br" && node.localName !== "fld") continue;
      const runProps = child(node, "rPr");
      const points = (numberAttr(runProps, "sz") ?? fallbackSize) / 100;
      runs.push({
        text: node.localName === "br" ? "\n" : (child(node, "t")?.textContent ?? ""),
        size: points / widthPoints,
        bold: attr(runProps, "b") === "1",
        italic: attr(runProps, "i") === "1",
        underline: (attr(runProps, "u") ?? "none") !== "none",
        color: solidFill(runProps, context.theme) ?? inheritedColor,
      });
    }
    const hasText = runs.some((run) => run.text !== "");
    if (!runs.length) {
      runs.push({
        text: "",
        size: fallbackSize / 100 / widthPoints,
        bold: false,
        italic: false,
        underline: false,
      });
    }
    return {
      runs,
      align:
        align === "ctr"
          ? "center"
          : align === "r"
            ? "right"
            : align === "just"
              ? "justify"
              : "left",
      bullet: hasText && hasBullet(props, chain),
      level,
    };
  });
}

function toBox(raw: { x: number; y: number; w: number; h: number }, context: Context): Box {
  return {
    x: raw.x / context.slideWidth,
    y: raw.y / context.slideHeight,
    w: raw.w / context.slideWidth,
    h: raw.h / context.slideHeight,
  };
}

function readShapes(tree: Element, context: Context, transform: Transform): SlideElement[] {
  const elements: SlideElement[] = [];
  for (const node of Array.from(tree.children)) {
    if (node.localName === "grpSp") {
      const xfrm = xfrmOf(node);
      const outer = rawBox(xfrm);
      const chOff = child(xfrm, "chOff");
      const chExt = child(xfrm, "chExt");
      const cx = numberAttr(chOff, "x") ?? 0;
      const cy = numberAttr(chOff, "y") ?? 0;
      const cw = numberAttr(chExt, "cx") || outer?.w || 1;
      const ch = numberAttr(chExt, "cy") || outer?.h || 1;
      const inner: Transform = outer
        ? (box) =>
            transform({
              x: outer.x + ((box.x - cx) * outer.w) / cw,
              y: outer.y + ((box.y - cy) * outer.h) / ch,
              w: (box.w * outer.w) / cw,
              h: (box.h * outer.h) / ch,
            })
        : transform;
      elements.push(...readShapes(node, context, inner));
      continue;
    }
    const sources = inherited(node, context);
    const own = rawBox(xfrmOf(node));
    const raw = own ?? sources.map((source) => rawBox(xfrmOf(source))).find(Boolean);
    if (!raw) continue;
    const box = toBox(transform(raw), context);
    if (node.localName === "sp") {
      const props = child(node, "spPr");
      const geometry = attr(child(props, "prstGeom"), "prst");
      const line = child(props, "ln");
      const anchor = attr(child(child(node, "txBody"), "bodyPr"), "anchor");
      elements.push({
        kind: "shape",
        box,
        fill: child(props, "noFill") ? undefined : solidFill(props, context.theme),
        border: child(line, "noFill") ? undefined : solidFill(line, context.theme),
        round: geometry === "ellipse" ? "ellipse" : geometry === "roundRect" ? "rounded" : "none",
        anchor: anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top",
        paragraphs: paragraphs(node, sources, context),
      });
    } else if (node.localName === "pic") {
      const embed = attr(path(node, "blipFill", "blip"), "embed");
      const target = embed ? context.rels.get(embed) : undefined;
      const src = target && !target.external ? imageDataUrl(context.pkg, target.target) : undefined;
      if (src) elements.push({ kind: "image", box, src });
      else elements.push({ kind: "placeholder", box, label: "media" });
    } else if (node.localName === "graphicFrame") {
      const data = path(node, "graphic", "graphicData");
      const table = child(data, "tbl");
      if (table) {
        const rows = children(table, "tr").map((row) =>
          children(row, "tc").map((cell) =>
            children(child(cell, "txBody"), "p")
              .map((p) =>
                descendants(p, "t")
                  .map((t) => t.textContent ?? "")
                  .join(""),
              )
              .join("\n"),
          ),
        );
        elements.push({ kind: "table", box, rows });
      } else {
        const uri = attr(data, "uri") ?? "";
        elements.push({
          kind: "placeholder",
          box,
          label: uri.includes("chart") ? "chart" : "media",
        });
      }
    }
  }
  return elements;
}

function background(doc: Document | undefined, theme: Theme): string | undefined {
  const bg = path(doc?.documentElement, "cSld", "bg");
  return solidFill(child(bg, "bgPr"), theme) ?? color(child(bg, "bgRef"), theme);
}

/** The slides of a .pptx as positioned boxes, close enough to read the deck without PowerPoint. */
export function readPresentation(bytes: Uint8Array): Presentation {
  const pkg = new OoxmlPackage(bytes);
  const presentationPath = "ppt/presentation.xml";
  const presentation = pkg.xml(presentationPath);
  if (!presentation) throw new Error("Not a presentation");
  const size = child(presentation.documentElement, "sldSz");
  const slideWidth = numberAttr(size, "cx") || 12_192_000;
  const slideHeight = numberAttr(size, "cy") || 6_858_000;
  const rels = pkg.rels(presentationPath);
  const ids = children(path(presentation.documentElement, "sldIdLst"), "sldId");
  const slides: Slide[] = [];
  for (const id of ids.slice(0, PPTX_MAX_SLIDES)) {
    const slidePath = rels.get(relId(id) ?? "")?.target;
    const doc = slidePath ? pkg.xml(slidePath) : undefined;
    if (!slidePath || !doc) continue;
    const slideRels = pkg.rels(slidePath);
    const layoutPath = [...slideRels.values()].find((rel) =>
      rel.type.endsWith("/slideLayout"),
    )?.target;
    const layoutDoc = layoutPath ? pkg.xml(layoutPath) : undefined;
    const masterPath = layoutPath
      ? [...pkg.rels(layoutPath).values()].find((rel) => rel.type.endsWith("/slideMaster"))?.target
      : undefined;
    const masterDoc = masterPath ? pkg.xml(masterPath) : undefined;
    const theme = masterPath ? readTheme(pkg, masterPath) : new Map<string, string>();
    const context: Context = {
      pkg,
      theme,
      rels: slideRels,
      layout: placeholderMap(layoutDoc),
      master: placeholderMap(masterDoc),
      textStyles: child(masterDoc?.documentElement, "txStyles"),
      slideWidth,
      slideHeight,
    };
    const tree = path(doc.documentElement, "cSld", "spTree");
    slides.push({
      background:
        background(doc, theme) ?? background(layoutDoc, theme) ?? background(masterDoc, theme),
      elements: tree ? readShapes(tree, context, (box) => box) : [],
    });
  }
  return { aspect: slideWidth / slideHeight, slides, truncated: ids.length > PPTX_MAX_SLIDES };
}
