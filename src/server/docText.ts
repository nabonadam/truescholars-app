/**
 * Text from a questionnaire, interview guide or codebook: PDF, Word, Excel, plain text or CSV.
 * Photos and scanned PDFs have no text layer; they return null here and are transcribed by the AI instead.
 */

import { unzipSync, strFromU8 } from "fflate";

export const DOC_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  md: "text/plain",
  csv: "text/csv",
  rtf: "application/rtf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
export const IMAGE_MAX_MB = 5; // the AI reads images up to 5 MB
export const DOC_MAX_MB = 20;

export const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
export const isImage = (mime: string) => mime.startsWith("image/");

const MAX_CHARS = 60_000;

function decodeXml(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

const tidy = (s: string) =>
  s
    .replace(/\u0000/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_CHARS);

/** Word: paragraphs, table cells and line breaks from word/document.xml. */
export function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
  const xml = files["word/document.xml"];
  if (!xml) return "";
  const body = strFromU8(xml)
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tc>/g, " | ")
    .replace(/<[^>]+>/g, "");
  return tidy(decodeXml(body));
}

/** Excel: every sheet's cells, row by row (shared strings resolved). Codebooks are mostly text, which is what matters. */
export function xlsxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name) });
  const shared = files["xl/sharedStrings.xml"]
    ? [...strFromU8(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => decodeXml(m[1].replace(/<[^>]+>/g, "")))
    : [];
  const sheets = Object.keys(files)
    .filter((n) => n.startsWith("xl/worksheets/"))
    .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));
  const out: string[] = [];
  for (const name of sheets) {
    for (const row of strFromU8(files[name]).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [...row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attrs, inner]) => {
        const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? inner.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? "";
        return /t="s"/.test(attrs) ? (shared[Number(v)] ?? "") : decodeXml(v);
      });
      if (cells.some((c) => c.trim())) out.push(cells.join(" | "));
      if (out.length > 5000) break;
    }
  }
  return tidy(out.join("\n"));
}

function rtfText(s: string) {
  return tidy(s.replace(/\\par[d]?/g, "\n").replace(/\{\\[^{}]*\}/g, "").replace(/\\[a-z]+-?\d* ?/g, "").replace(/[{}]/g, ""));
}

/**
 * Plain text from a file, or null when it has none to read (images, scanned PDFs): those are transcribed by the AI.
 * Throws a plain-language Error when the file can't be opened at all.
 */
export async function extractText(name: string, bytes: Uint8Array, readPdf: (b: Uint8Array) => Promise<{ pages: string[] }>): Promise<string | null> {
  const ext = extOf(name);
  if (ext === "pdf") {
    const { pages } = await readPdf(bytes);
    const text = tidy(pages.map((p, i) => `[Page ${i + 1}]\n${p}`).join("\n\n"));
    // a scan has almost no text layer
    return text.replace(/\[Page \d+\]/g, "").replace(/\s/g, "").length < 150 ? null : text;
  }
  if (ext === "docx") {
    try {
      return docxText(bytes) || null;
    } catch {
      throw new Error("That Word file couldn't be opened. Save it again as .docx or PDF and try once more.");
    }
  }
  if (ext === "xlsx") {
    try {
      return xlsxText(bytes) || null;
    } catch {
      throw new Error("That Excel file couldn't be opened. Save it again as .xlsx or CSV and try once more.");
    }
  }
  if (ext === "rtf") return rtfText(new TextDecoder().decode(bytes)) || null;
  if (["txt", "md", "csv"].includes(ext)) return tidy(new TextDecoder().decode(bytes)) || null;
  return null;
}
