import type {
  AdapterContext,
  ConnectorCall,
  ConnectorEvent,
  ConnectorProvider,
  ConnectorTool,
} from "@rakazo/adapter-kit";
import { deadlineSignal } from "@rakazo/core";
import type { SignInClient } from "../../../integrations/sign-in-delegation.js";
import {
  MICROSOFT_GRAPH_CONNECTOR_ID,
  MICROSOFT_GRAPH_TOOLS,
} from "./microsoft-graph.tool-definition.js";

const SIGN_IN_HOST = "login.microsoftonline.com";
const GRAPH = "https://graph.microsoft.com/v1.0";
const GRAPH_SCOPE = "https://graph.microsoft.com/.default offline_access";
const REQUEST_TIMEOUT_MS = 30_000;
const RENEW_BEFORE_MS = 60_000;
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_READ_BYTES = 1024 * 1024;
const TEXT_FILE = /\.(txt|md|csv|tsv|json|xml|html?|ya?ml|log|ini|py|js|ts|sql)$/i;
const SIGN_IN_AGAIN = "Sign in to Rakazo with Microsoft again to let bots use Microsoft 365.";

/** The tenant's token endpoint, when the sign-in issuer is a Microsoft Entra ID tenant. */
export function microsoftTokenUrl(issuer: string): string | undefined {
  const url = URL.parse(issuer);
  const match = url?.pathname.match(/^\/([^/]+)\/v2\.0\/?$/);
  if (url?.protocol !== "https:" || url.host !== SIGN_IN_HOST || !match) return undefined;
  return `https://${SIGN_IN_HOST}/${match[1]}/oauth2/v2.0/token`;
}

export interface MicrosoftGraphDeps {
  /** Whether the person has a stored sign-in refresh token. */
  hasRefreshToken(userId: string): Promise<boolean>;
  refreshToken(userId: string, signal: AbortSignal): Promise<string | undefined>;
  fetch?: typeof fetch;
}

/** Microsoft 365 tools that act as the person signed in, or undefined for another issuer. */
export function microsoftGraphConnector(
  client: SignInClient | undefined,
  deps: MicrosoftGraphDeps,
): MicrosoftGraphConnector | undefined {
  const tokenUrl = client && microsoftTokenUrl(client.issuer);
  return client && tokenUrl ? new MicrosoftGraphConnector(client, tokenUrl, deps) : undefined;
}

class GraphError extends Error {}

type Args = Record<string, unknown>;
// biome-ignore lint/suspicious/noExplicitAny: Graph answers are read field by field.
type Json = any;
type Graph = (
  path: string,
  init?: { method?: string; body?: unknown; text?: string },
) => Promise<Json>;

export class MicrosoftGraphConnector implements ConnectorProvider {
  private readonly tokens = new Map<
    string,
    { accessToken: string; expiresAt: number; refreshToken: string }
  >();
  private readonly fetch: typeof fetch;

  constructor(
    private readonly client: SignInClient,
    private readonly tokenUrl: string,
    private readonly deps: MicrosoftGraphDeps,
  ) {
    this.fetch = deps.fetch ?? fetch;
  }

  describe() {
    return {
      id: MICROSOFT_GRAPH_CONNECTOR_ID,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { discover: true, oauth: false, secretsBrokered: true },
    };
  }

  async discoverTools(context: AdapterContext): Promise<ConnectorTool[]> {
    if (!(await this.deps.hasRefreshToken(context.userId))) return [];
    return Object.values(MICROSOFT_GRAPH_TOOLS).map((tool) => ({
      ...tool,
      route: { connectorId: MICROSOFT_GRAPH_CONNECTOR_ID, toolName: tool.name },
    }));
  }

  async *execute(call: ConnectorCall, context: AdapterContext): AsyncIterable<ConnectorEvent> {
    const handler = HANDLERS[call.tool];
    if (!handler) {
      yield { type: "error", message: `Unknown Microsoft 365 tool ${call.tool}` };
      return;
    }
    try {
      const signal = deadlineSignal(REQUEST_TIMEOUT_MS, context.signal);
      const accessToken = await this.accessToken(context.userId, signal);
      const graph: Graph = (path, init) => this.graph(accessToken, path, signal, init);
      yield { type: "result", data: await handler(call.args, graph) };
    } catch (error) {
      if (!(error instanceof GraphError)) throw error;
      yield { type: "error", message: error.message };
    }
  }

  private async accessToken(userId: string, signal: AbortSignal): Promise<string> {
    const cached = this.tokens.get(userId);
    if (cached && cached.expiresAt - RENEW_BEFORE_MS > Date.now()) return cached.accessToken;
    const refreshToken = cached?.refreshToken ?? (await this.deps.refreshToken(userId, signal));
    if (!refreshToken) throw new GraphError(SIGN_IN_AGAIN);
    const response = await this.fetch(this.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.client.clientId,
        client_secret: this.client.clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        scope: GRAPH_SCOPE,
      }),
      signal,
    });
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!response.ok || !body.access_token) {
      this.tokens.delete(userId);
      throw new GraphError(
        body.error === "invalid_grant" || body.error === "interaction_required"
          ? SIGN_IN_AGAIN
          : `Microsoft sign-in could not renew access (${response.status}).`,
      );
    }
    this.tokens.set(userId, {
      accessToken: body.access_token,
      expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
      refreshToken: body.refresh_token ?? refreshToken,
    });
    return body.access_token;
  }

  private async graph(
    accessToken: string,
    path: string,
    signal: AbortSignal,
    init: { method?: string; body?: unknown; text?: string } = {},
  ) {
    const headers: Record<string, string> = {
      authorization: `Bearer ${accessToken}`,
      consistencylevel: "eventual",
      prefer: 'outlook.body-content-type="text"',
    };
    let body: string | undefined;
    if (init.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.body);
    } else if (init.text !== undefined) {
      headers["content-type"] = "text/plain; charset=utf-8";
      body = init.text;
    }
    const response = await this.fetch(`${GRAPH}${path}`, {
      method: init.method ?? "GET",
      headers,
      body,
      signal,
    });
    if (response.status === 202 || response.status === 204) return {};
    const type = response.headers.get("content-type") ?? "";
    const parsed = type.includes("json")
      ? await response.json().catch(() => ({}))
      : await response.text();
    if (!response.ok) {
      const message =
        typeof parsed === "object" && typeof parsed?.error?.message === "string"
          ? parsed.error.message
          : `request failed`;
      throw new GraphError(`Microsoft 365 answered ${response.status}: ${message}`);
    }
    return parsed;
  }
}

function text(args: Args, key: string, required = true): string {
  const value = args[key];
  if (typeof value === "string" && value.trim()) return value.trim();
  if (required) throw new GraphError(`${key} is required`);
  return "";
}

function count(args: Args): number {
  const value = Number(args.top ?? 20);
  return Number.isInteger(value) ? Math.min(Math.max(value, 1), 50) : 20;
}

const id = (value: string) => encodeURIComponent(value);
const drivePath = (value: string) =>
  value
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
const addresses = (value: string) =>
  value
    .split(/[,;]/)
    .map((address) => address.trim())
    .filter(Boolean)
    .map((address) => ({ emailAddress: { address } }));
const plain = (html: unknown) =>
  typeof html === "string"
    ? html
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    : "";
const person = (user: Json) => ({
  id: user.id,
  name: user.displayName,
  email: user.mail ?? user.userPrincipalName,
});

const PEOPLE = "$select=id,displayName,mail,userPrincipalName";
const MAIL_LIST = "$select=id,subject,from,receivedDateTime,bodyPreview,isRead";
const DRIVE_ITEM = "$select=id,name,size,folder,file,lastModifiedDateTime,webUrl";

const HANDLERS: Record<string, (args: Args, graph: Graph) => Promise<unknown>> = {
  [MICROSOFT_GRAPH_TOOLS.findPeople.name]: async (args, graph) => {
    const query = text(args, "query");
    if (query.includes("@")) return [person(await graph(`/users/${id(query)}?${PEOPLE}`))];
    const search = encodeURIComponent(`"displayName:${query.replaceAll('"', "")}"`);
    const found = await graph(`/users?$search=${search}&$top=${count(args)}&${PEOPLE}`);
    return (found.value ?? []).map(person);
  },
  [MICROSOFT_GRAPH_TOOLS.listMail.name]: async (args, graph) => {
    const search = text(args, "search", false);
    const filter = search
      ? `$search=${encodeURIComponent(`"${search.replaceAll('"', "")}"`)}`
      : "$orderby=receivedDateTime%20desc";
    const mail = await graph(`/me/messages?$top=${count(args)}&${MAIL_LIST}&${filter}`);
    return (mail.value ?? []).map((message: Json) => ({
      id: message.id,
      subject: message.subject,
      from: message.from?.emailAddress,
      received: message.receivedDateTime,
      read: message.isRead,
      preview: message.bodyPreview,
    }));
  },
  [MICROSOFT_GRAPH_TOOLS.readMail.name]: async (args, graph) => {
    const message = await graph(
      `/me/messages/${id(text(args, "messageId"))}?$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,body`,
    );
    return {
      id: message.id,
      subject: message.subject,
      from: message.from?.emailAddress,
      to: (message.toRecipients ?? []).map((entry: Json) => entry.emailAddress),
      cc: (message.ccRecipients ?? []).map((entry: Json) => entry.emailAddress),
      received: message.receivedDateTime,
      body: message.body?.content,
    };
  },
  [MICROSOFT_GRAPH_TOOLS.sendMail.name]: async (args, graph) => {
    const to = addresses(text(args, "to"));
    await graph("/me/sendMail", {
      method: "POST",
      body: {
        message: {
          subject: text(args, "subject"),
          body: { contentType: "Text", content: text(args, "body") },
          toRecipients: to,
          ccRecipients: addresses(text(args, "cc", false)),
        },
        saveToSentItems: true,
      },
    });
    return { sent: true, to: to.map((entry) => entry.emailAddress.address) };
  },
  [MICROSOFT_GRAPH_TOOLS.searchSites.name]: async (args, graph) => {
    const sites = await graph(
      `/sites?search=${encodeURIComponent(text(args, "query"))}&$select=id,displayName,webUrl`,
    );
    return (sites.value ?? []).map((site: Json) => ({
      id: site.id,
      name: site.displayName,
      url: site.webUrl,
    }));
  },
  [MICROSOFT_GRAPH_TOOLS.listDrives.name]: async (args, graph) => {
    const drives = await graph(`/sites/${id(text(args, "siteId"))}/drives?$select=id,name,webUrl`);
    return (drives.value ?? []).map((drive: Json) => ({
      driveId: drive.id,
      name: drive.name,
      url: drive.webUrl,
    }));
  },
  [MICROSOFT_GRAPH_TOOLS.listFolder.name]: async (args, graph) => {
    const drive = `/drives/${id(text(args, "driveId"))}`;
    const path = drivePath(text(args, "path", false));
    const items = await graph(
      `${drive}/${path ? `root:/${path}:` : "root"}/children?$top=200&${DRIVE_ITEM}`,
    );
    return (items.value ?? []).map((item: Json) => ({
      itemId: item.id,
      name: item.name,
      type: item.folder ? "folder" : "file",
      size: item.size,
      modified: item.lastModifiedDateTime,
      url: item.webUrl,
    }));
  },
  [MICROSOFT_GRAPH_TOOLS.readFile.name]: async (args, graph) => {
    const item = `/drives/${id(text(args, "driveId"))}/items/${id(text(args, "itemId"))}`;
    const details = await graph(`${item}?${DRIVE_ITEM}`);
    const summary = {
      itemId: details.id,
      name: details.name,
      size: details.size,
      type: details.file?.mimeType,
      url: details.webUrl,
    };
    const readable =
      !details.folder &&
      details.size <= MAX_READ_BYTES &&
      (String(details.file?.mimeType ?? "").startsWith("text/") || TEXT_FILE.test(details.name));
    return readable ? { ...summary, content: String(await graph(`${item}/content`)) } : summary;
  },
  [MICROSOFT_GRAPH_TOOLS.uploadFile.name]: async (args, graph) => {
    const content = typeof args.content === "string" ? args.content : text(args, "content");
    if (new TextEncoder().encode(content).byteLength > MAX_UPLOAD_BYTES)
      throw new GraphError("The file is larger than 4 MB.");
    const path = drivePath(text(args, "path"));
    if (!path) throw new GraphError("path is required");
    const item = await graph(`/drives/${id(text(args, "driveId"))}/root:/${path}:/content`, {
      method: "PUT",
      text: content,
    });
    return { itemId: item.id, name: item.name, size: item.size, url: item.webUrl };
  },
  [MICROSOFT_GRAPH_TOOLS.listChats.name]: async (args, graph) => {
    const chats = await graph(`/me/chats?$top=${count(args)}&$expand=members`);
    return (chats.value ?? []).map((chat: Json) => ({
      chatId: chat.id,
      topic: chat.topic,
      type: chat.chatType,
      members: (chat.members ?? []).map((member: Json) => member.displayName),
    }));
  },
  [MICROSOFT_GRAPH_TOOLS.listChatMessages.name]: async (args, graph) => {
    const messages = await graph(
      `/me/chats/${id(text(args, "chatId"))}/messages?$top=${count(args)}`,
    );
    return (messages.value ?? [])
      .filter((message: Json) => message.messageType === "message" && !message.deletedDateTime)
      .map((message: Json) => ({
        id: message.id,
        from: message.from?.user?.displayName,
        sent: message.createdDateTime,
        text: plain(message.body?.content),
      }));
  },
  [MICROSOFT_GRAPH_TOOLS.sendChatMessage.name]: async (args, graph) => {
    const chatId = text(args, "chatId", false);
    const to = text(args, "to", false);
    if (Boolean(chatId) === Boolean(to)) throw new GraphError("Give either chatId or to.");
    let target = chatId;
    if (!target) {
      const [me, recipient] = await Promise.all([
        graph("/me?$select=id"),
        graph(`/users/${id(to)}?$select=id`),
      ]);
      const member = (userId: string) => ({
        "@odata.type": "#microsoft.graph.aadUserConversationMember",
        roles: ["owner"],
        "user@odata.bind": `${GRAPH}/users('${userId}')`,
      });
      const chat = await graph("/chats", {
        method: "POST",
        body: { chatType: "oneOnOne", members: [member(me.id), member(recipient.id)] },
      });
      target = chat.id;
    }
    const sent = await graph(`/chats/${id(target)}/messages`, {
      method: "POST",
      body: { body: { content: text(args, "text") } },
    });
    return { sent: true, chatId: target, messageId: sent.id };
  },
};
