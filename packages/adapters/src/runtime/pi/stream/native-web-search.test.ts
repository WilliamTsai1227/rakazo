import { describe, expect, it } from "vitest";
import { nativeWebSearchPayload } from "./native-web-search.js";

const codex = { api: "openai-codex-responses", provider: "openai-codex" } as const;
const anthropic = { api: "anthropic-messages", provider: "anthropic" } as const;
const fn = (name: string) => ({ type: "function", name });

describe("native web search on subscription sign-ins", () => {
  it("swaps the bot's search for the hosted one on ChatGPT", () => {
    const payload = { model: "m", tools: [fn("web_search"), fn("web_fetch")] };
    expect(nativeWebSearchPayload(codex, payload, "token")).toEqual({
      model: "m",
      tools: [fn("web_fetch"), { type: "web_search" }],
    });
  });

  it("adds Claude's server search beside the renamed tool on a Claude sign-in", () => {
    const payload = { tools: [{ name: "WebSearch", input_schema: {} }] };
    expect(nativeWebSearchPayload(anthropic, payload, "sk-ant-oat01-x")).toEqual({
      tools: [
        { name: "WebSearch", input_schema: {} },
        { type: "web_search_20250305", name: "web_search", max_uses: 5 },
      ],
    });
  });

  it("leaves Anthropic API keys alone, since each search is billed", () => {
    const payload = { tools: [{ name: "web_search", input_schema: {} }] };
    expect(nativeWebSearchPayload(anthropic, payload, "sk-ant-api03-x")).toBeUndefined();
  });

  it("adds nothing when the bot has web tools turned off", () => {
    expect(nativeWebSearchPayload(codex, { tools: [fn("read_file")] }, "token")).toBeUndefined();
  });
});
