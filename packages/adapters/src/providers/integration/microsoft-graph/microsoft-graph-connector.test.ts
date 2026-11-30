import type { AdapterContext, ConnectorEvent } from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import { microsoftGraphConnector, microsoftTokenUrl } from "./microsoft-graph-connector.js";

const ISSUER = "https://login.microsoftonline.com/fake-tenant/v2.0";
const CLIENT = { issuer: ISSUER, clientId: "fake-client", clientSecret: "fake-secret" };
const context: AdapterContext = {
  operationId: "op",
  traceId: "trace",
  spaceId: "space",
  userId: "user-1",
  signal: new AbortController().signal,
};

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };

type Answer = { status?: number; json?: unknown };

function fakeMicrosoft(
  graph: (call: Call) => Answer = () => ({}),
  token: Answer = { json: { access_token: "fake-access", expires_in: 3600 } },
) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body === undefined ? undefined : String(init.body),
    };
    calls.push(call);
    const answer = call.url.endsWith("/oauth2/v2.0/token") ? token : graph(call);
    return Response.json(answer.json ?? {}, { status: answer.status ?? 200 });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

function connector(fetch: typeof globalThis.fetch, refreshToken: string | undefined) {
  const created = microsoftGraphConnector(CLIENT, {
    hasRefreshToken: async () => refreshToken !== undefined,
    refreshToken: async () => refreshToken,
    fetch,
  });
  if (!created) throw new Error("expected a connector");
  return created;
}

async function run(
  graph: ReturnType<typeof connector>,
  tool: string,
  args: Record<string, unknown>,
): Promise<ConnectorEvent[]> {
  const events: ConnectorEvent[] = [];
  for await (const event of graph.execute({ tool, args, executionId: "exec" }, context))
    events.push(event);
  return events;
}

describe("microsoft graph connector", () => {
  it("acts only for an Entra ID tenant issuer", () => {
    expect(microsoftTokenUrl(ISSUER)).toBe(
      "https://login.microsoftonline.com/fake-tenant/oauth2/v2.0/token",
    );
    expect(microsoftTokenUrl("https://identity.example.com")).toBeUndefined();
    expect(
      microsoftGraphConnector(
        { ...CLIENT, issuer: "https://identity.example.com" },
        { hasRefreshToken: async () => true, refreshToken: async () => "fake-rt" },
      ),
    ).toBeUndefined();
  });

  it("offers its tools only to a person whose sign-in granted a refresh token", async () => {
    const { fetch } = fakeMicrosoft();
    expect(await connector(fetch, undefined).discoverTools(context)).toEqual([]);
    const tools = await connector(fetch, "fake-rt").discoverTools(context);
    expect(tools.find((tool) => tool.name === "outlook_send_mail")).toMatchObject({
      readOnly: false,
      route: { connectorId: "microsoft-graph", toolName: "outlook_send_mail" },
    });
  });

  it("renews access with the stored refresh token once, then calls Graph as the person", async () => {
    const { calls, fetch } = fakeMicrosoft((call) =>
      call.url.includes("/me/messages")
        ? { json: { value: [{ id: "m1", subject: "Hello", isRead: false }] } }
        : {},
    );
    const graph = connector(fetch, "fake-rt");
    await run(graph, "outlook_list_mail", {});
    const events = await run(graph, "outlook_list_mail", { top: 5 });

    expect(events).toEqual([
      {
        type: "result",
        data: [expect.objectContaining({ id: "m1", subject: "Hello", read: false })],
      },
    ]);
    const renewals = calls.filter((call) => call.url.endsWith("/token"));
    expect(renewals).toHaveLength(1);
    expect(Object.fromEntries(new URLSearchParams(renewals[0]!.body))).toMatchObject({
      client_id: "fake-client",
      client_secret: "fake-secret",
      grant_type: "refresh_token",
      refresh_token: "fake-rt",
    });
    expect(calls.at(-1)?.headers.authorization).toBe("Bearer fake-access");
  });

  it("asks the person to sign in again when the refresh token is refused", async () => {
    const { fetch } = fakeMicrosoft(undefined, { status: 400, json: { error: "invalid_grant" } });
    expect(await run(connector(fetch, "fake-rt"), "teams_list_chats", {})).toEqual([
      {
        type: "error",
        message: "Sign in to Rakazo with Microsoft again to let bots use Microsoft 365.",
      },
    ]);
  });

  it("messages a person directly by opening their one-on-one chat first", async () => {
    const { calls, fetch } = fakeMicrosoft((call) => {
      if (call.url.endsWith("/me?$select=id")) return { json: { id: "me-id" } };
      if (call.url.includes("/users/")) return { json: { id: "them-id" } };
      if (call.url.endsWith("/chats") && call.method === "POST") return { json: { id: "chat-1" } };
      return { json: { id: "msg-1" } };
    });
    const events = await run(connector(fetch, "fake-rt"), "teams_send_chat_message", {
      to: "someone@example.com",
      text: "Hi",
    });

    expect(events).toEqual([
      { type: "result", data: { sent: true, chatId: "chat-1", messageId: "msg-1" } },
    ]);
    const posted = calls.at(-1)!;
    expect(posted.url).toBe("https://graph.microsoft.com/v1.0/chats/chat-1/messages");
    expect(JSON.parse(posted.body!)).toEqual({ body: { content: "Hi" } });
  });
});
