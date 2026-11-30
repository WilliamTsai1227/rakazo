import type { ConnectorTool } from "@rakazo/adapter-kit";

export const MICROSOFT_GRAPH_CONNECTOR_ID = "microsoft-graph";

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const top = { type: "integer", minimum: 1, maximum: 50, description: "How many to return." };

export const MICROSOFT_GRAPH_TOOLS = {
  findPeople: {
    name: "microsoft_find_people",
    description:
      "Find people in the user's Microsoft 365 organization by name or email address. Returns their ids, names and email addresses.",
    inputSchema: object(
      { query: { type: "string", description: "A name or an email address." }, top },
      ["query"],
    ),
    readOnly: true,
  },
  listMail: {
    name: "outlook_list_mail",
    description:
      "List the newest messages in the user's Outlook mailbox, optionally only those matching a search.",
    inputSchema: object({
      search: { type: "string", description: "Words to search subjects, bodies and senders." },
      top,
    }),
    readOnly: true,
  },
  readMail: {
    name: "outlook_read_mail",
    description: "Read one Outlook message in full by its id.",
    inputSchema: object({ messageId: { type: "string" } }, ["messageId"]),
    readOnly: true,
  },
  sendMail: {
    name: "outlook_send_mail",
    description: "Send an email from the user's Outlook mailbox.",
    inputSchema: object(
      {
        to: { type: "string", description: "Recipient email addresses, separated by commas." },
        cc: { type: "string", description: "Copy recipients, separated by commas." },
        subject: { type: "string" },
        body: { type: "string", description: "Plain text body." },
      },
      ["to", "subject", "body"],
    ),
    readOnly: false,
    outgoingDraft: {
      kind: "email",
      source: "Outlook",
      keys: { to: "to", subject: "subject", body: "body" },
    },
  },
  searchSites: {
    name: "sharepoint_search_sites",
    description: "Find SharePoint sites the user can open. Returns each site's id and name.",
    inputSchema: object(
      { query: { type: "string", description: "Words in the site name; * lists all." } },
      ["query"],
    ),
    readOnly: true,
  },
  listDrives: {
    name: "sharepoint_list_libraries",
    description: "List the document libraries of a SharePoint site, with each library's drive id.",
    inputSchema: object({ siteId: { type: "string" } }, ["siteId"]),
    readOnly: true,
  },
  listFolder: {
    name: "sharepoint_list_folder",
    description:
      "List the files and folders in a document library folder. Omit the path for the library's top folder.",
    inputSchema: object(
      {
        driveId: { type: "string" },
        path: { type: "string", description: "Folder path inside the library, like Reports/2026." },
      },
      ["driveId"],
    ),
    readOnly: true,
  },
  readFile: {
    name: "sharepoint_read_file",
    description:
      "Read a text file from a document library by its item id. Other files return their details and size only.",
    inputSchema: object({ driveId: { type: "string" }, itemId: { type: "string" } }, [
      "driveId",
      "itemId",
    ]),
    readOnly: true,
  },
  uploadFile: {
    name: "sharepoint_upload_file",
    description:
      "Create or replace a text file in a document library. Files up to 4 MB; the path includes the file name.",
    inputSchema: object(
      {
        driveId: { type: "string" },
        path: { type: "string", description: "Path inside the library, like Reports/summary.md." },
        content: { type: "string" },
      },
      ["driveId", "path", "content"],
    ),
    readOnly: false,
  },
  listChats: {
    name: "teams_list_chats",
    description: "List the user's recent Teams chats with their ids, topics and members.",
    inputSchema: object({ top }),
    readOnly: true,
  },
  listChatMessages: {
    name: "teams_list_chat_messages",
    description: "List the newest messages in one Teams chat.",
    inputSchema: object({ chatId: { type: "string" }, top }, ["chatId"]),
    readOnly: true,
  },
  sendChatMessage: {
    name: "teams_send_chat_message",
    description:
      "Send a Teams message as the user. Give a chat id to post in an existing chat, or a person's email address to message them directly.",
    inputSchema: object(
      {
        chatId: { type: "string" },
        to: { type: "string", description: "Email address of one person, instead of a chat id." },
        text: { type: "string" },
      },
      ["text"],
    ),
    readOnly: false,
    outgoingDraft: { kind: "message", source: "Teams", keys: { to: "to", body: "text" } },
  },
} satisfies Record<string, ConnectorTool>;
