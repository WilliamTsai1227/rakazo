// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ChatMarkdown } from "./markdown.web";
import { normalizeMathDelimiters } from "./math.web";

async function render(markdown: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ChatMarkdown>{markdown}</ChatMarkdown>);
  });
  return {
    container,
    async cleanup() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("web markdown code highlighting", () => {
  it("colours a fenced block by its language once the highlighter loads", async () => {
    const view = await render("```ts\nconst answer = 42;\n```");
    await vi.waitFor(() => {
      expect(view.container.querySelector("pre code .token.keyword")?.textContent).toBe("const");
    });
    expect(view.container.querySelector("pre code")?.textContent).toBe("const answer = 42;");
    await view.cleanup();
  });

  it("leaves a fence in an unknown language as plain text", async () => {
    const view = await render("```ts\nconst a = 1;\n```\n\n```nosuchlanguage\nplain words\n```");
    // The known block colouring means the highlighter has loaded for both.
    await vi.waitFor(() => {
      expect(view.container.querySelector("pre code .token.keyword")).not.toBeNull();
    });
    const unknown = view.container.querySelectorAll("pre code")[1];
    expect(unknown?.querySelector(".token")).toBeNull();
    expect(unknown?.textContent).toBe("plain words\n");
    await view.cleanup();
  });
});

describe("web markdown math", () => {
  it("typesets inline and display math", async () => {
    const view = await render("Area is $$\\pi r^2$$.\n\n$$\n\\frac{a}{b}\n$$");
    await vi.waitFor(() => {
      expect(view.container.querySelectorAll(".katex")).toHaveLength(2);
    });
    expect(view.container.querySelector(".rk-chat-markdown-math .katex-display")).not.toBeNull();
    await view.cleanup();
  });

  it("keeps single dollar amounts as text", async () => {
    const view = await render("It costs $5 and $10 later.");
    expect(view.container.textContent).toBe("It costs $5 and $10 later.");
    expect(view.container.querySelector(".katex, code")).toBeNull();
    await view.cleanup();
  });

  it("rewrites LaTeX delimiters outside code only", () => {
    expect(normalizeMathDelimiters("Let \\(x\\) be \\[x^2\\]")).toBe(
      "Let $$x$$ be \n$$\nx^2\n$$\n",
    );
    expect(normalizeMathDelimiters("`\\(x\\)`")).toBe("`\\(x\\)`");
    expect(normalizeMathDelimiters("```tex\n\\(x\\)\n```")).toBe("```tex\n\\(x\\)\n```");
  });
});
