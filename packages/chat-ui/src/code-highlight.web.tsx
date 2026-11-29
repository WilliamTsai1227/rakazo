import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { usePageAppearance } from "./appearance.web";

type PrismRenderer = typeof import("prism-react-renderer");

// The highlighter loads the first time a message shows a code block, never with the chat.
let highlighterLoad: Promise<PrismRenderer> | undefined;
let highlighter: PrismRenderer | undefined;

function loadHighlighter(): Promise<PrismRenderer> {
  highlighterLoad ??= import("prism-react-renderer").then(
    (module) => {
      highlighter = module;
      return module;
    },
    (error: unknown) => {
      highlighterLoad = undefined;
      throw error;
    },
  );
  return highlighterLoad;
}

const LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  yml: "yaml",
  html: "markup",
  xml: "markup",
  svg: "markup",
  md: "markdown",
  "c++": "cpp",
  kt: "kotlin",
  objc: "objectivec",
};

/** Highlighter grammar for a fence's language, or undefined when none is bundled. */
function grammarName(language: string, renderer: PrismRenderer): string | undefined {
  const name = LANGUAGE_ALIASES[language.toLowerCase()] ?? language.toLowerCase();
  return name in renderer.Prism.languages ? name : undefined;
}

function useHighlighter(enabled: boolean): PrismRenderer | undefined {
  const [loaded, setLoaded] = useState(highlighter);
  useEffect(() => {
    if (!enabled || loaded) return;
    let current = true;
    loadHighlighter().then(
      (module) => {
        if (current) setLoaded(module);
      },
      // Without the chunk the block stays plain text, which is still correct.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [enabled, loaded]);
  return loaded;
}

/**
 * The code of a fenced block, coloured by language once the highlighter loads. Until then, and
 * for languages it does not know, the plain text shows so nothing waits on the chunk.
 */
export function HighlightedCode({
  code,
  language,
  fallback,
}: {
  code: string;
  language: string;
  fallback: ReactNode;
}) {
  const appearance = usePageAppearance();
  const renderer = useHighlighter(language !== "");
  const grammar = renderer ? grammarName(language, renderer) : undefined;
  if (!renderer || !grammar) return fallback;
  const theme = appearance === "light" ? renderer.themes.oneLight : renderer.themes.oneDark;
  return (
    <renderer.Highlight code={code} language={grammar} theme={theme}>
      {({ tokens, getLineProps, getTokenProps }) => (
        <code className={`language-${language}`}>
          {tokens.map((line, lineIndex) => {
            // The card keeps its own background; only token colours come from the theme.
            const { style: _lineStyle, ...lineProps } = getLineProps({ line });
            return (
              <span key={lineIndex} {...lineProps}>
                {line.map((token, tokenIndex) =>
                  // An empty line arrives as one "\n" token; the separator below already ends it.
                  token.empty ? null : <span key={tokenIndex} {...getTokenProps({ token })} />,
                )}
                {lineIndex < tokens.length - 1 ? "\n" : null}
              </span>
            );
          })}
        </code>
      )}
    </renderer.Highlight>
  );
}
