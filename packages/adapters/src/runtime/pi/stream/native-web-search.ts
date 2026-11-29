import type { Api, Model } from "@earendil-works/pi-ai";

/** The name Rakazo's own search tool has in a request; Claude Code sign-ins rename it. */
const OWN_SEARCH_TOOL_NAMES = new Set(["web_search", "WebSearch"]);
const ANTHROPIC_MAX_SEARCHES = 5;

type ToolEntry = { type?: unknown; name?: unknown };
type Payload = { tools?: unknown };

const hasOwnSearchTool = (tools: ToolEntry[]) =>
  tools.some((tool) => typeof tool.name === "string" && OWN_SEARCH_TOOL_NAMES.has(tool.name));

/** A Claude sign-in token, as opposed to an Anthropic API key, which bills each search. */
const isClaudeSignInToken = (token: string | undefined) => !!token?.includes("sk-ant-oat");

/** Whether a request to this model can carry the provider's own search. */
export const mayUseNativeWebSearch = (model: Pick<Model<Api>, "api" | "provider">) =>
  model.provider === "openai-codex" ||
  model.api === "openai-codex-responses" ||
  model.api === "anthropic-messages";

/**
 * The provider's own hosted search, used in place of Rakazo's keyless search on a subscription
 * sign-in. It is added only when the bot's own search tool is in the request, so a bot with web
 * tools turned off stays without search.
 */
export function nativeWebSearchPayload(
  model: Pick<Model<Api>, "api" | "provider">,
  payload: unknown,
  accessToken: string | undefined,
): unknown {
  if (!payload || typeof payload !== "object") return undefined;
  const body = payload as Payload;
  if (!Array.isArray(body.tools)) return undefined;
  const tools = body.tools as ToolEntry[];
  if (!hasOwnSearchTool(tools)) return undefined;

  if (model.provider === "openai-codex" || model.api === "openai-codex-responses") {
    if (tools.some((tool) => tool.type === "web_search")) return undefined;
    // Two tools that both search would split the model's choice; the hosted one cites sources.
    const kept = tools.filter((tool) => tool.name !== "web_search");
    return { ...body, tools: [...kept, { type: "web_search" }] };
  }

  if (model.api === "anthropic-messages" && isClaudeSignInToken(accessToken)) {
    if (tools.some((tool) => tool.name === "web_search")) return undefined;
    return {
      ...body,
      tools: [
        ...tools,
        { type: "web_search_20250305", name: "web_search", max_uses: ANTHROPIC_MAX_SEARCHES },
      ],
    };
  }
  return undefined;
}
