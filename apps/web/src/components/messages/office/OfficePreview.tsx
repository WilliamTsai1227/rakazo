import { i18n } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import { cn, Spinner, Tabs, TabsList, TabsTrigger } from "@rakazo/ui-web";
import type { CSSProperties } from "react";
import { useEffect, useMemo, useState } from "react";
import { Notice } from "../../Notice";
import { SandboxedHtmlViewer } from "../SandboxedHtmlViewer";
import { renderDocxDocument } from "./docx";
import type { OfficeKind } from "./office-kind";
import type { Paragraph, Presentation, Slide, SlideElement } from "./pptx";
import { readPresentation } from "./pptx";
import type { Sheet } from "./xlsx";
import { columnName, readWorkbook, XLSX_MAX_COLUMNS, XLSX_MAX_ROWS } from "./xlsx";

type Props = { kind: OfficeKind; bytes: Uint8Array; name: string };

export default function OfficePreview({ kind, bytes, name }: Props) {
  if (kind === "docx") return <DocumentPreview bytes={bytes} name={name} />;
  if (kind === "xlsx") return <SpreadsheetPreview bytes={bytes} />;
  return <SlidesPreview bytes={bytes} />;
}

function PreviewFailed() {
  const { t } = useLingui();
  return (
    <Notice tone="error" className="m-5">
      {t`This file could not be previewed. Download it to open it.`}
    </Notice>
  );
}

function DocumentPreview({ bytes, name }: { bytes: Uint8Array; name: string }) {
  const { t } = useLingui();
  const [state, setState] = useState<{ html?: string; failed?: boolean }>({});
  useEffect(() => {
    let current = true;
    renderDocxDocument(bytes).then(
      (html) => {
        if (current) setState({ html });
      },
      () => {
        if (current) setState({ failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [bytes]);
  if (state.failed) return <PreviewFailed />;
  if (state.html === undefined) {
    return (
      <div className="absolute inset-0 grid place-items-center text-muted-foreground">
        <Spinner aria-label={t`Loading preview…`} />
      </div>
    );
  }
  return <SandboxedHtmlViewer html={state.html} title={name} className="h-full w-full bg-muted" />;
}

function useParsed<T>(bytes: Uint8Array, parse: (bytes: Uint8Array) => T) {
  return useMemo(() => {
    try {
      return { value: parse(bytes) };
    } catch {
      return { failed: true as const };
    }
  }, [bytes, parse]);
}

const parseWorkbook = (bytes: Uint8Array) => readWorkbook(bytes, i18n.locale || "en");

function SpreadsheetPreview({ bytes }: { bytes: Uint8Array }) {
  const { t } = useLingui();
  const parsed = useParsed(bytes, parseWorkbook);
  const [active, setActive] = useState(0);
  if (!parsed.value) return <PreviewFailed />;
  const sheets = parsed.value;
  const sheet = sheets[Math.min(active, sheets.length - 1)];
  if (!sheet) return <PreviewFailed />;
  return (
    <div className="flex h-full flex-col">
      {sheets.length > 1 ? (
        <div className="shrink-0 overflow-x-auto border-b border-border px-4 py-2">
          <Tabs value={String(active)} onValueChange={(value) => setActive(Number(value))}>
            <TabsList aria-label={t`Sheets`}>
              {sheets.map((item, index) => (
                <TabsTrigger key={`${index}-${item.name}`} value={String(index)}>
                  {item.name}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      ) : null}
      <SheetGrid sheet={sheet} />
      {sheet.truncated ? (
        <p className="shrink-0 border-t border-border px-4 py-2 text-body-sm text-muted-foreground">
          {t`Showing the first ${XLSX_MAX_ROWS} rows and ${XLSX_MAX_COLUMNS} columns. Download the file to see the rest.`}
        </p>
      ) : null}
    </div>
  );
}

function SheetGrid({ sheet }: { sheet: Sheet }) {
  const { t } = useLingui();
  if (!sheet.rows.length) {
    return <p className="p-8 text-body text-muted-foreground">{t`This sheet is empty.`}</p>;
  }
  const width = sheet.rows[0]?.length ?? 0;
  return (
    <div data-file-preview-body className="min-h-0 flex-1 overflow-auto">
      <table className="border-separate border-spacing-0 text-body-sm text-foreground">
        <thead>
          <tr>
            <th className="sticky top-0 left-0 z-20 border-b border-e border-border bg-muted" />
            {Array.from({ length: width }, (_, index) => (
              <th
                key={index}
                scope="col"
                className="sticky top-0 z-10 min-w-16 border-b border-e border-border bg-muted px-2 py-1 font-medium text-muted-foreground"
              >
                {columnName(sheet.firstColumn + index)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((row, rowIndex) => (
            <tr key={sheet.firstRow + rowIndex}>
              <th
                scope="row"
                className="sticky left-0 z-10 border-b border-e border-border bg-muted px-2 py-1 text-end font-medium text-muted-foreground tabular-nums"
              >
                {sheet.firstRow + rowIndex}
              </th>
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  title={cell.text.length > 40 ? cell.text : undefined}
                  className={cn(
                    "max-w-[22rem] truncate border-b border-e border-border px-2 py-1 whitespace-nowrap",
                    cell.numeric && "text-end tabular-nums",
                    cell.bold && "font-semibold",
                  )}
                >
                  {cell.text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SlidesPreview({ bytes }: { bytes: Uint8Array }) {
  const { t } = useLingui();
  const parsed = useParsed(bytes, readPresentation);
  if (!parsed.value) return <PreviewFailed />;
  const deck: Presentation = parsed.value;
  if (!deck.slides.length) {
    return (
      <p className="p-8 text-body text-muted-foreground">{t`This presentation has no slides.`}</p>
    );
  }
  return (
    <div data-file-preview-body className="flex flex-col gap-6 bg-muted px-4 py-6 sm:px-8">
      {deck.slides.map((slide, index) => (
        <figure key={index} className="m-0">
          <SlideView slide={slide} aspect={deck.aspect} />
          <figcaption className="mt-2 text-center text-body-sm text-muted-foreground tabular-nums">
            {t`Slide ${index + 1} of ${deck.slides.length}`}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

const percent = (value: number) => `${value * 100}%`;

function SlideView({ slide, aspect }: { slide: Slide; aspect: number }) {
  return (
    <div
      className="relative w-full overflow-hidden rounded-md shadow-sm ring-1 ring-border"
      // Slide content keeps its own colours; container units scale text with the slide's width.
      style={{
        aspectRatio: String(aspect),
        background: slide.background ?? "white",
        color: "black",
        containerType: "inline-size",
      }}
    >
      {slide.elements.map((element, index) => (
        <SlideElementView key={index} element={element} />
      ))}
    </div>
  );
}

function SlideElementView({ element }: { element: SlideElement }) {
  const { t } = useLingui();
  const position: CSSProperties = {
    position: "absolute",
    left: percent(element.box.x),
    top: percent(element.box.y),
    width: percent(element.box.w),
    height: percent(element.box.h),
  };
  if (element.kind === "image") {
    return <img src={element.src} alt="" style={{ ...position, objectFit: "fill" }} />;
  }
  if (element.kind === "placeholder") {
    return (
      <div
        style={position}
        className="grid place-items-center rounded border border-dashed border-current text-[1.4cqw] opacity-50"
      >
        {element.label === "chart" ? t`Chart` : t`Media`}
      </div>
    );
  }
  if (element.kind === "table") {
    return (
      <div style={position} className="overflow-hidden">
        <table className="h-full w-full border-collapse text-[1.3cqw]">
          <tbody>
            {element.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td
                    key={cellIndex}
                    className={cn(
                      "border border-current/20 px-[0.6cqw] py-[0.3cqw] align-top whitespace-pre-line",
                      rowIndex === 0 && "font-semibold",
                    )}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div
      style={{
        ...position,
        background: element.fill,
        border: element.border ? `1px solid ${element.border}` : undefined,
        borderRadius:
          element.round === "ellipse" ? "50%" : element.round === "rounded" ? "8%" : undefined,
        display: "flex",
        flexDirection: "column",
        justifyContent:
          element.anchor === "middle"
            ? "center"
            : element.anchor === "bottom"
              ? "flex-end"
              : "flex-start",
        padding: "0.6cqw 0.8cqw",
        overflow: "hidden",
      }}
    >
      {element.paragraphs.map((paragraph, index) => (
        <ParagraphView key={index} paragraph={paragraph} />
      ))}
    </div>
  );
}

function ParagraphView({ paragraph }: { paragraph: Paragraph }) {
  const size = Math.max(...paragraph.runs.map((run) => run.size));
  return (
    <p
      style={{
        margin: 0,
        textAlign: paragraph.align,
        fontSize: `${size * 100}cqw`,
        lineHeight: 1.2,
        paddingInlineStart: paragraph.bullet ? `${1.6 + paragraph.level * 2}cqw` : undefined,
        position: "relative",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
      }}
    >
      {paragraph.bullet ? (
        <span
          aria-hidden="true"
          style={{ position: "absolute", insetInlineStart: `${paragraph.level * 2}cqw` }}
        >
          •
        </span>
      ) : null}
      {paragraph.runs.map((run, index) => (
        <span
          key={index}
          style={{
            fontSize: `${run.size * 100}cqw`,
            fontWeight: run.bold ? 700 : undefined,
            fontStyle: run.italic ? "italic" : undefined,
            textDecoration: run.underline ? "underline" : undefined,
            color: run.color,
          }}
        >
          {run.text || "​"}
        </span>
      ))}
    </p>
  );
}
