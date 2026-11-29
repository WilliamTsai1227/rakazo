import type { AdapterContext } from "@rakazo/adapter-kit";
import { MediaGenerationError } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { CodexMediaGenerationProvider, imageFromCodexStream } from "./codex-media.js";

const context: AdapterContext = {
  spaceId: "space",
  userId: "owner",
  operationId: "op",
  traceId: "trace",
  signal: new AbortController().signal,
};
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const b64 = (bytes: number[]) => Buffer.from(bytes).toString("base64");
const claims = Buffer.from(
  JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-1" } }),
).toString("base64url");
const TOKEN = `header.${claims}.signature`;
const sse = (...events: unknown[]) =>
  events.map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`).join("");
const imageItem = (result: string) => ({
  type: "response.output_item.done",
  item: { type: "image_generation_call", result },
});

describe("ChatGPT subscription image generation", () => {
  it("asks the hosted image tool for one image and returns it", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(
          sse(
            { type: "response.output_item.done", item: { type: "reasoning" } },
            imageItem(b64(PNG)),
          ),
        ),
      );
    const provider = new CodexMediaGenerationProvider({ accessToken: TOKEN, model: "m", fetch });
    expect(await provider.generateImage({ prompt: "a red circle" }, context)).toEqual({
      mimeType: "image/png",
      bytes: new Uint8Array(PNG),
    });
    const [, init] = fetch.mock.calls[0]!;
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.get("chatgpt-account-id")).toBe("acct-1");
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ model: "m", store: false, stream: true });
    expect(body.tools).toEqual([{ type: "image_generation", output_format: "png" }]);
    expect(provider.prices.imageMicros).toBe(0);
  });

  it("reports a usage limit as a rate limit", () => {
    expect(() => imageFromCodexStream(sse({ type: "error", code: "usage_limit_reached" }))).toThrow(
      new MediaGenerationError("rate_limit"),
    );
  });

  it("fails when the model answered without an image", () => {
    expect(() =>
      imageFromCodexStream(
        sse({ type: "response.output_item.done", item: { type: "message", content: [] } }),
      ),
    ).toThrow(new MediaGenerationError("provider_failure"));
  });

  it("maps a refused sign-in to an authentication error", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("no", { status: 401 }));
    const provider = new CodexMediaGenerationProvider({ accessToken: TOKEN, model: "m", fetch });
    await expect(provider.generateImage({ prompt: "x" }, context)).rejects.toEqual(
      new MediaGenerationError("authentication"),
    );
  });
});
