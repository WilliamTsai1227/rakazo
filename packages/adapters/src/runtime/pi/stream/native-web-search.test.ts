import { afterEach, describe, expect, it, vi } from "vitest";
import { mayUseNativeWebSearch, nativeWebSearchPayload } from "./native-web-search.js";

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

describe("hosted web search on declared gateway models", () => {
  const completions = {
    api: "openai-completions",
    provider: "openai-compatible",
    id: "gpt-4o",
  } as const;
  const responses = { api: "openai-responses", provider: "local", id: "gpt-4o" } as const;
  const messages = {
    api: "anthropic-messages",
    provider: "openai-compatible",
    id: "claude",
  } as const;
  const chatTool = (name: string) => ({ type: "function", function: { name } });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("asks a Chat Completions gateway for its provider's search and keeps the bot's tool", () => {
    vi.stubEnv("RAKAZO_HOSTED_WEB_SEARCH_MODELS", "gpt-4o, claude");
    const payload = { tools: [chatTool("web_search")] };
    expect(nativeWebSearchPayload(completions, payload, "key")).toEqual({
      tools: [chatTool("web_search")],
      web_search_options: { search_context_size: "medium" },
    });
  });

  it("swaps in the hosted tool on Responses and Anthropic Messages gateways", () => {
    vi.stubEnv("RAKAZO_HOSTED_WEB_SEARCH_MODELS", "gpt-4o,claude");
    expect(nativeWebSearchPayload(responses, { tools: [fn("web_search")] }, "key")).toEqual({
      tools: [{ type: "web_search" }],
    });
    expect(
      nativeWebSearchPayload(
        messages,
        { tools: [{ name: "web_search", input_schema: {} }] },
        "key",
      ),
    ).toEqual({ tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }] });
  });

  it("leaves models that are not declared alone", () => {
    vi.stubEnv("RAKAZO_HOSTED_WEB_SEARCH_MODELS", "other-model");
    expect(
      nativeWebSearchPayload(completions, { tools: [chatTool("web_search")] }, "key"),
    ).toBeUndefined();
    expect(mayUseNativeWebSearch(completions)).toBe(false);
  });
});
