import { strFromU8, unzipSync } from "fflate";

/** Uncompressed bytes an Office file may expand to before its preview is refused. */
const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;
const MAX_PARTS = 5_000;

export class OfficePreviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfficePreviewError";
  }
}

export type Relationship = { target: string; type: string; external: boolean };

/** A read-only Office Open XML package (.docx, .xlsx, .pptx are zip files of XML parts). */
export class OoxmlPackage {
  private readonly parts: Record<string, Uint8Array>;
  private readonly parsed = new Map<string, Document | undefined>();

  constructor(bytes: Uint8Array) {
    let total = 0;
    let count = 0;
    try {
      this.parts = unzipSync(bytes, {
        filter(file) {
          count += 1;
          total += file.originalSize;
          if (count > MAX_PARTS || total > MAX_UNZIPPED_BYTES) {
            throw new OfficePreviewError("This file is too large to preview.");
          }
          return true;
        },
      });
    } catch (error) {
      if (error instanceof OfficePreviewError) throw error;
      throw new OfficePreviewError("This file could not be opened.");
    }
  }

  bytes(path: string): Uint8Array | undefined {
    return this.parts[path];
  }

  xml(path: string): Document | undefined {
    if (this.parsed.has(path)) return this.parsed.get(path);
    const bytes = this.parts[path];
    let doc: Document | undefined;
    if (bytes) {
      const parsed = new DOMParser().parseFromString(strFromU8(bytes), "application/xml");
      doc = parsed.getElementsByTagName("parsererror").length ? undefined : parsed;
    }
    this.parsed.set(path, doc);
    return doc;
  }

  /** The relationships a part declares, keyed by id, with targets resolved to package paths. */
  rels(path: string): Map<string, Relationship> {
    const slash = path.lastIndexOf("/");
    const dir = path.slice(0, slash + 1);
    const relsPath = `${dir}_rels/${path.slice(slash + 1)}.rels`;
    const result = new Map<string, Relationship>();
    const doc = this.xml(relsPath);
    if (!doc) return result;
    for (const rel of descendants(doc.documentElement, "Relationship")) {
      const id = rel.getAttribute("Id");
      const target = rel.getAttribute("Target");
      if (!id || !target) continue;
      const external = rel.getAttribute("TargetMode") === "External";
      result.set(id, {
        target: external ? target : resolvePartPath(dir, target),
        type: rel.getAttribute("Type") ?? "",
        external,
      });
    }
    return result;
  }
}

export function resolvePartPath(dir: string, target: string): string {
  const segments = (target.startsWith("/") ? target.slice(1) : `${dir}${target}`).split("/");
  const resolved: string[] = [];
  for (const segment of segments) {
    if (segment === "..") resolved.pop();
    else if (segment !== "." && segment !== "") resolved.push(segment);
  }
  return resolved.join("/");
}

/** Direct children with this local name, whatever namespace prefix the file uses. */
export function children(element: Element | null | undefined, localName: string): Element[] {
  if (!element) return [];
  return Array.from(element.children).filter((child) => child.localName === localName);
}

export function child(element: Element | null | undefined, localName: string): Element | undefined {
  if (!element) return undefined;
  for (const item of Array.from(element.children)) if (item.localName === localName) return item;
  return undefined;
}

/** The first element at the end of a path of local names. */
export function path(element: Element | null | undefined, ...names: string[]): Element | undefined {
  let current: Element | undefined = element ?? undefined;
  for (const name of names) current = child(current, name);
  return current;
}

export function descendants(element: Element | null | undefined, localName: string): Element[] {
  if (!element) return [];
  return Array.from(element.getElementsByTagNameNS("*", localName));
}

/** An attribute in any namespace, such as r:id or r:embed, by its local name. */
export function attr(element: Element | null | undefined, localName: string): string | undefined {
  if (!element) return undefined;
  for (const item of Array.from(element.attributes)) {
    if (item.localName === localName) return item.value;
  }
  return undefined;
}

const RELATIONSHIPS_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** The r:id an element points at a related part with. A plain id attribute is something else. */
export function relId(element: Element | null | undefined): string | undefined {
  return element?.getAttributeNS(RELATIONSHIPS_NS, "id") ?? undefined;
}

export function numberAttr(element: Element | null | undefined, localName: string) {
  const value = Number(attr(element, localName));
  return Number.isFinite(value) ? value : undefined;
}

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};

/** A data URL for an image part, or undefined for formats a browser cannot show (EMF, WMF). */
export function imageDataUrl(pkg: OoxmlPackage, partPath: string): string | undefined {
  const type = IMAGE_TYPES[partPath.split(".").pop()?.toLowerCase() ?? ""];
  const bytes = pkg.bytes(partPath);
  if (!type || !bytes) return undefined;
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
}
