// Shown only inside the sandboxed preview frame, so these are document colours, not app theme.
const PAGE_STYLE = `
html, body { margin: 0; }
body { background: #eceef1; }
.docx-wrapper { background: transparent !important; padding: 24px 12px !important; }
.docx-wrapper > section.docx { box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18); margin-bottom: 24px !important; }
`;

/**
 * A .docx rendered to a standalone HTML document for the sandboxed preview frame. Images become
 * data URLs, embedded HTML chunks and fonts are skipped, so the page needs nothing from the network.
 */
export async function renderDocxDocument(bytes: Uint8Array): Promise<string> {
  const { renderAsync } = await import("docx-preview");
  const body = document.createElement("div");
  const styles = document.createElement("div");
  await renderAsync(new Uint8Array(bytes), body, styles, {
    className: "docx",
    inWrapper: true,
    breakPages: true,
    ignoreFonts: true,
    useBase64URL: true,
    renderAltChunks: false,
    renderComments: false,
    renderChanges: false,
    experimental: false,
  });
  return `<!doctype html><html><head><meta charset="utf-8"><style>${PAGE_STYLE}</style>${styles.innerHTML}</head><body>${body.innerHTML}</body></html>`;
}
