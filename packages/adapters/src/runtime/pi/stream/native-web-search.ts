import type { Api, Model } from "@earendil-works/pi-ai";
import { declaredVisionModelIds } from "../../../models/model-modalities.js";
import { LOCAL_PROVIDER_ID } from "../models/pi-local-provider-id.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "../models/pi-openai-compatible-provider.js";

/** The name Rakazo's own search tool has in a request; Claude Code sign-ins rename it. */
const OWN_SEARCH_TOOL_NAMES = new Set(["web_search", "WebSearch"]);
const ANTHROPIC_MAX_SEARCHES = 5;
const ANTHROPIC_SEARCH_TOOL = {
  type: "web_search_20250305",
  name: "web_search",
  max_uses: ANTHROPIC_MAX_SEARCHES,
};

/**
 * Model ids on a self-hosted or OpenAI-compatible endpoint (a gateway such as LiteLLM) whose
 * upstream model can search the web itself, declared by the operator like the vision list.
 */
export const HOSTED_WEB_SEARCH_MODELS_ENV = "RAKAZO_HOSTED_WEB_SEARCH_MODELS";

type ToolEntry = { type?: unknown; name?: unknown; function?: { name?: unknown } };
type Payload = { tools?: unknown; web_search_options?: unknown };
type SearchModel = Pick<Model<Api>, "api" | "provider"> & { id?: string };

/** A tool's name in any wire format: top-level, or nested under `function` in Chat Completions. */
const toolName = (tool: ToolEntry) =>
  typeof tool.name === "string"
    ? tool.name
    : typeof tool.function?.name === "string"
      ? tool.function.name
      : undefined;

const isOwnSearchTool = (tool: ToolEntry) => OWN_SEARCH_TOOL_NAMES.has(toolName(tool) ?? "");

/** A Claude sign-in token, as opposed to an Anthropic API key, which bills each search. */
const isClaudeSignInToken = (token: string | undefined) => !!token?.includes("sk-ant-oat");

const isSubscriptionCodex = (model: SearchModel) =>
  model.provider === "openai-codex" || model.api === "openai-codex-responses";

/** An operator-declared model behind a gateway that brings its provider's own search. */
function isDeclaredHostedSearchModel(model: SearchModel): boolean {
  if (!model.id || isSubscriptionCodex(model)) return false;
  if (model.provider !== LOCAL_PROVIDER_ID && model.provider !== OPENAI_COMPATIBLE_PROVIDER_ID)
    return false;
  return declaredVisionModelIds(HOSTED_WEB_SEARCH_MODELS_ENV).has(model.id);
}

/** Whether a request to this model can carry the provider's own search. */
export const mayUseNativeWebSearch = (model: SearchModel) =>
  isSubscriptionCodex(model) ||
  model.api === "anthropic-messages" ||
  isDeclaredHostedSearchModel(model);

/**
 * The provider's own hosted search, used on subscription sign-ins in place of Rakazo's keyless
 * search, and on gateway models the operator declared. It is added only when the bot's own search
 * tool is in the request, so a bot with web tools turned off stays without search.
 */
export function nativeWebSearchPayload(
  model: SearchModel,
  payload: unknown,
  accessToken: string | undefined,
): unknown {
  if (!payload || typeof payload !== "object") return undefined;
  const body = payload as Payload;
  if (!Array.isArray(body.tools)) return undefined;
  const tools = body.tools as ToolEntry[];
  if (!tools.some(isOwnSearchTool)) return undefined;
  const declared = isDeclaredHostedSearchModel(model);

  if (isSubscriptionCodex(model) || (declared && model.api === "openai-responses")) {
    if (tools.some((tool) => tool.type === "web_search")) return undefined;
    // Two tools that both search would split the model's choice; the hosted one cites sources.
    const kept = tools.filter((tool) => !isOwnSearchTool(tool));
    return { ...body, tools: [...kept, { type: "web_search" }] };
  }

  if (model.api === "anthropic-messages") {
    if (tools.some((tool) => tool.type === ANTHROPIC_SEARCH_TOOL.type)) return undefined;
    if (isClaudeSignInToken(accessToken)) {
      // Claude Code sign-ins rename Rakazo's tool, so the server tool's name is free.
      if (tools.some((tool) => toolName(tool) === "web_search")) return undefined;
      return { ...body, tools: [...tools, ANTHROPIC_SEARCH_TOOL] };
    }
    if (!declared) return undefined;
    // Rakazo's own tool already holds the name the server tool needs; the hosted one replaces it.
    return {
      ...body,
      tools: [...tools.filter((tool) => !isOwnSearchTool(tool)), ANTHROPIC_SEARCH_TOOL],
    };
  }

  if (declared && model.api === "openai-completions") {
    if (body.web_search_options !== undefined) return undefined;
    // Gateways such as LiteLLM turn this into each provider's own search (OpenAI, Claude, Gemini,
    // Perplexity). Rakazo's tool stays, so a model that cannot search natively still can.
    return { ...body, web_search_options: { search_context_size: "medium" } };
  }
  return undefined;
}
