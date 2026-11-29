export type OfficeKind = "docx" | "xlsx" | "pptx";

const OFFICE_KINDS: Record<string, OfficeKind> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

/** The Office format the web app can preview for this file type, if any. */
export function officePreviewKind(mimeType: string): OfficeKind | undefined {
  return OFFICE_KINDS[mimeType.split(";")[0]?.trim().toLowerCase() ?? ""];
}
