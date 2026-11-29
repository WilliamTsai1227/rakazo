import type {
  AdapterContext,
  GeneratedMedia,
  MediaGenerationInput,
  MediaGenerationProvider,
  MediaVideoJob,
} from "@rakazo/adapter-kit";
import { MediaGenerationError } from "@rakazo/adapter-kit";
import { ATTACHMENT_MAX_BASE64_LENGTH } from "@rakazo/contracts";
import { deadlineSignal, ResponseTooLargeError } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { detectImageMimeType } from "../../../media/image-mime-type.js";
import {
  checkMediaModelId,
  decodeImagesApiBase64,
  mediaHttpError,
} from "../../../media/images-api.js";
import {
  GENERATED_IMAGE_MIME_TYPES,
  mediaPromptSchema,
  validateGeneratedMedia,
} from "../../../media/media-generation-provider.js";
import type { MediaModelOption } from "../../../media/media-models.js";
import { readBodyCapped } from "../../../web/web-ssrf.js";

const ENDPOINT = "https://chatgpt.com/backend-api/codex/responses";
const OPENAI_AUTH_CLAIMS = "https://api.openai.com/auth";
const IMAGE_DEADLINE_MS = 240_000;
/** The image arrives in its output item and again in the completed response, plus the events around them. */
const MAX_STREAM_BYTES = ATTACHMENT_MAX_BASE64_LENGTH * 3 + 1024 * 1024;

/** The chat models that can call the image tool on a ChatGPT subscription; the first is the default. */
export const CODEX_IMAGE_MODELS: readonly MediaModelOption[] = [
  { id: "gpt-6.1-sol", label: "ChatGPT image generation (GPT-6.1 Sol)" },
  { id: "gpt-6-luna", label: "ChatGPT image generation (GPT-6 Luna)" },
];

/** The ChatGPT workspace the sign-in belongs to, which the backend requires on every request. */
export function codexAccountId(accessToken: string): string {
  try {
    const payload = JSON.parse(
      Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString(),
    );
    const id = payload?.[OPENAI_AUTH_CLAIMS]?.chatgpt_account_id ?? payload?.chatgpt_account_id;
    if (typeof id === "string" && id) return id;
  } catch {
    // Falls through to the authentication error below.
  }
  throw new MediaGenerationError("authentication");
}

/** The base64 image the first finished image tool call in a Responses event stream holds. */
export function imageFromCodexStream(stream: string): string {
  for (const line of stream.split("\n")) {
    if (!line.startsWith("data:")) continue;
    let event: { type?: string; item?: { type?: string; result?: unknown }; code?: string };
    try {
      event = JSON.parse(line.slice(5));
    } catch {
      continue;
    }
    if (event.type === "error" || event.type === "response.failed") {
      throw new MediaGenerationError(
        /rate_limit|usage_limit/i.test(line) ? "rate_limit" : "provider_failure",
      );
    }
    if (
      event.type === "response.output_item.done" &&
      event.item?.type === "image_generation_call" &&
      typeof event.item.result === "string" &&
      event.item.result
    )
      return event.item.result;
  }
  throw new MediaGenerationError("provider_failure");
}

/**
 * Images through a ChatGPT subscription sign-in: the Codex Responses backend's hosted image tool,
 * driven by a chat model. Usage counts against the subscription, so Rakazo charges nothing.
 */
export class CodexMediaGenerationProvider implements MediaGenerationProvider {
  readonly id = "openai-codex";
  readonly capabilities = { images: true, video: false, offline: false };
  readonly prices = { imageMicros: 0, videoMicros: 0 };
  constructor(
    private readonly options: { accessToken: string; model: string; fetch?: typeof fetch },
  ) {
    checkMediaModelId(options.model);
  }

  async generateImage(
    input: MediaGenerationInput,
    context: AdapterContext,
  ): Promise<GeneratedMedia> {
    const parsed = mediaPromptSchema.safeParse({ prompt: input.prompt });
    if (!parsed.success) throw new MediaGenerationError("invalid_input");
    context.signal.throwIfAborted();
    const signal = deadlineSignal(IMAGE_DEADLINE_MS, context.signal);
    let stream: string;
    try {
      const response = await (this.options.fetch ?? fetch)(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.accessToken}`,
          "chatgpt-account-id": codexAccountId(this.options.accessToken),
          "OpenAI-Beta": "responses=experimental",
          accept: "text/event-stream",
          "content-type": "application/json",
          originator: "pi",
        },
        body: JSON.stringify({
          model: this.options.model,
          store: false,
          stream: true,
          instructions:
            "Generate exactly one image for the request with the image generation tool. Do not ask questions.",
          input: [{ role: "user", content: [{ type: "input_text", text: parsed.data.prompt }] }],
          tools: [{ type: "image_generation", output_format: "png" }],
          tool_choice: "auto",
          reasoning: { effort: "low" },
        }),
        signal,
        redirect: "error",
      });
      if (!response.ok) {
        void bestEffort("cancel media response", response.body?.cancel());
        throw mediaHttpError(response.status);
      }
      stream = new TextDecoder().decode(await readBodyCapped(response, MAX_STREAM_BYTES, signal));
    } catch (error) {
      context.signal.throwIfAborted();
      if (error instanceof MediaGenerationError) throw error;
      throw new MediaGenerationError(
        error instanceof ResponseTooLargeError ? "output_limit" : "provider_failure",
      );
    }
    const bytes = decodeImagesApiBase64(imageFromCodexStream(stream));
    const mimeType = detectImageMimeType(bytes);
    if (!mimeType || !GENERATED_IMAGE_MIME_TYPES.has(mimeType))
      throw new MediaGenerationError("provider_failure");
    const output = { bytes, mimeType } as GeneratedMedia;
    validateGeneratedMedia(output, "image");
    return output;
  }

  async generateVideo(): Promise<MediaVideoJob> {
    throw new MediaGenerationError("unsupported");
  }

  async pollVideo(): Promise<MediaVideoJob> {
    throw new MediaGenerationError("unsupported");
  }
}
