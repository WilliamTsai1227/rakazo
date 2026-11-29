import type { ReactNode } from "react";
import { useEffect, useState } from "react";

type Katex = typeof import("katex").default;

// KaTeX and its stylesheet load the first time a message shows math, never with the chat.
let katexLoad: Promise<Katex> | undefined;
let katex: Katex | undefined;

function loadKatex(): Promise<Katex> {
  katexLoad ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([module]) => {
      katex = module.default;
      return katex;
    },
    (error: unknown) => {
      katexLoad = undefined;
      throw error;
    },
  );
  return katexLoad;
}

const MAX_RENDERED = 200;
const rendered = new Map<string, string | null>();

function renderMath(engine: Katex, source: string, display: boolean): string | null {
  const key = `${display ? "D" : "I"}${source}`;
  const known = rendered.get(key);
  if (known !== undefined) return known;
  let html: string | null;
  try {
    // trust: false keeps \href, \url and \htmlClass out, so the markup cannot link or script.
    html = engine.renderToString(source, {
      displayMode: display,
      throwOnError: true,
      trust: false,
      strict: "ignore",
      output: "htmlAndMathml",
      maxSize: 50,
      maxExpand: 500,
    });
  } catch {
    html = null;
  }
  rendered.set(key, html);
  if (rendered.size > MAX_RENDERED) {
    const oldest = rendered.keys().next().value;
    if (oldest !== undefined) rendered.delete(oldest);
  }
  return html;
}

function useKatex(): Katex | undefined {
  const [loaded, setLoaded] = useState(katex);
  useEffect(() => {
    if (loaded) return;
    let current = true;
    loadKatex().then(
      (module) => {
        if (current) setLoaded(module);
      },
      // Without the chunk the source stays readable as code.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [loaded]);
  return loaded;
}

/**
 * Math typeset by KaTeX. While KaTeX loads, and for source it cannot parse, the fallback shows the
 * source so nothing is lost.
 */
export function MathFormula({
  source,
  display,
  fallback,
}: {
  source: string;
  display: boolean;
  fallback: ReactNode;
}) {
  const engine = useKatex();
  const html = engine ? renderMath(engine, source.trim(), display) : null;
  if (!html) return fallback;
  return display ? (
    <div
      className="rk-chat-markdown-math"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX output with trust off escapes all source text.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  ) : (
    // biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX output with trust off escapes all source text.
    <span dangerouslySetInnerHTML={{ __html: html }} />
  );
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Models often write LaTeX's \( \) and \[ \] delimiters, which Markdown reads as escaped brackets.
 * Rewrite them to $$ outside code so they typeset, leaving fenced and inline code untouched.
 */
export function normalizeMathDelimiters(source: string): string {
  if (!source.includes("\\(") && !source.includes("\\[")) return source;
  const lines = source.split("\n");
  let fence: string | undefined;
  const out: string[] = [];
  let prose: string[] = [];
  const flush = () => {
    if (prose.length) out.push(rewriteProse(prose.join("\n")));
    prose = [];
  };
  for (const line of lines) {
    const marker = line.match(FENCE)?.[1];
    if (fence) {
      out.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = undefined;
    } else if (marker) {
      flush();
      fence = marker;
      out.push(line);
    } else {
      prose.push(line);
    }
  }
  flush();
  return out.join("\n");
}

function rewriteProse(text: string): string {
  // Split out inline code spans so their backslashes stay as written.
  return text
    .split(/(`+[^`]*`+)/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_match, body: string) => `\n$$\n${body.trim()}\n$$\n`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_match, body: string) => `$$${body.trim()}$$`),
    )
    .join("");
}
