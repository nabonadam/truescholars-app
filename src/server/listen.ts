/**
 * Article Reader: listen to academic articles, read properly.
 *
 * 1. Clean: the PDF's text, minus running headers, footers and page numbers, with words broken
 *    across lines joined again and the reference list set aside.
 * 2. Script: Claude turns each part into speakable text, faithful to the paper's own words, without
 *    in-text citations, URLs or footnote markers; statistics and symbols said in words; tables,
 *    figures and equations described; sections marked; tricky names and terms given a pronunciation.
 * 3. Voice: each paragraph is spoken on demand (a little ahead of the listener) by a Standard
 *    (Azure) or Studio (ElevenLabs) voice, cached, with when each sentence starts for highlighting.
 * 4. Extras: a five-minute "key findings" track, the whole paper as one MP3, a private podcast feed
 *    and notes pinned to paragraphs.
 */

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { listenAudio, listenChunks, listenDocs, listenFeeds, listenNotes, users } from "@/db/schema";
import { readPdf } from "./lit";
import { notify } from "./notifications";
import { QualError } from "./qual";
import { claudeJson } from "./qualAnalysis";
import { deleteAudioPrefix, getAudio, putAudio } from "./qualStorage";
import { QuotaError, countUnit, metered, recordCost } from "./usage";

export class ListenError extends Error {}

const MAX_PDF = 40 * 1024 * 1024;
const WINDOW_CHARS = 9000;
const CHUNK_CHARS = 1100;
const STALE_MS = 10 * 60_000;

export type Kind = "front" | "heading" | "abstract" | "body" | "table" | "figure" | "equation" | "footnote" | "backmatter" | "references" | "summary";
export const KINDS: Kind[] = ["front", "heading", "abstract", "body", "table", "figure", "equation", "footnote", "backmatter", "references", "summary"];
export type Section = { title: string; n: number; kind: string };
export type Pron = { term: string; say: string };
export type CiteMode = "natural" | "full" | "short" | "off";
export const CITE_MODES: CiteMode[] = ["natural", "full", "short", "off"];
export const DEFAULT_CITE: CiteMode = "natural";
export type Settings = { voice?: string; speed?: number; skip?: Kind[]; cite?: CiteMode };
export const DEFAULT_SKIP: Kind[] = ["references"];
export type Doc = typeof listenDocs.$inferSelect & {
  sections: Section[];
  pron: Pron[];
  settings: Settings;
  position: { track?: string; n?: number; at?: number };
  progress: { done?: number; total?: number };
  full: Record<string, { status: string; key?: string; done?: number; total?: number; ms?: number; error?: string }>;
};
const asDoc = (d: typeof listenDocs.$inferSelect) => d as Doc;

// ───────── voices ─────────

export type Voice = { id: string; name: string; accent: string; gender: "female" | "male"; tier: "standard" | "studio"; provider: "azure" | "eleven"; ref: string };

const AZURE: Voice[] = [
  { id: "az-ava", name: "Ava", accent: "American", gender: "female", ref: "en-US-AvaMultilingualNeural" },
  { id: "az-andrew", name: "Andrew", accent: "American", gender: "male", ref: "en-US-AndrewMultilingualNeural" },
  { id: "az-sonia", name: "Sonia", accent: "British", gender: "female", ref: "en-GB-SoniaNeural" },
  { id: "az-ryan", name: "Ryan", accent: "British", gender: "male", ref: "en-GB-RyanNeural" },
  { id: "az-ezinne", name: "Ezinne", accent: "Nigerian", gender: "female", ref: "en-NG-EzinneNeural" },
  { id: "az-abeo", name: "Abeo", accent: "Nigerian", gender: "male", ref: "en-NG-AbeoNeural" },
  { id: "az-asilia", name: "Asilia", accent: "Kenyan", gender: "female", ref: "en-KE-AsiliaNeural" },
  { id: "az-chilemba", name: "Chilemba", accent: "Kenyan", gender: "male", ref: "en-KE-ChilembaNeural" },
].map((v) => ({ ...v, gender: v.gender as Voice["gender"], tier: "standard" as const, provider: "azure" as const }));

const ELEVEN: Voice[] = [
  { id: "el-rachel", name: "Rachel", accent: "American", gender: "female", ref: "21m00Tcm4TlvDq8ikWAM" },
  { id: "el-brian", name: "Brian", accent: "American", gender: "male", ref: "nPczCjzI2devNBz1zQrb" },
  { id: "el-alice", name: "Alice", accent: "British", gender: "female", ref: "Xb7hH8MSUJpSbSDYk0k2" },
  { id: "el-george", name: "George", accent: "British", gender: "male", ref: "JBFqnCBsd6RMkjVDRZzb" },
].map((v) => ({ ...v, gender: v.gender as Voice["gender"], tier: "studio" as const, provider: "eleven" as const }));

/** Extra Studio voices (for example a licensed Ghanaian voice) can be added without a code change: ELEVENLABS_VOICES='[{"id":"el-ama","name":"Ama","accent":"Ghanaian","gender":"female","ref":"<voice id>"}]'. */
function extraVoices(): Voice[] {
  try {
    const list = JSON.parse(process.env.ELEVENLABS_VOICES || "[]") as Partial<Voice>[];
    return list
      .filter((v) => v.id && v.name && v.ref)
      .map((v) => ({ id: String(v.id), name: String(v.name), accent: String(v.accent ?? ""), gender: v.gender === "male" ? "male" : "female", tier: "studio", provider: "eleven", ref: String(v.ref) }));
  } catch {
    return [];
  }
}

export const azureOn = () => !!(process.env.AZURE_SPEECH_KEY && process.env.AZURE_SPEECH_REGION);
export const elevenOn = () => !!process.env.ELEVENLABS_API_KEY;

export function voices(): Voice[] {
  return [...(azureOn() ? AZURE : []), ...(elevenOn() ? [...ELEVEN, ...extraVoices()] : [])];
}
export const defaultVoice = () => voices()[0]?.id ?? null;
const voiceById = (id: string | undefined) => voices().find((v) => v.id === id) ?? null;

/** A Studio minute counts as three listening minutes: those voices cost several times more. */
export const minuteWeight = (v: Voice) => (v.tier === "studio" ? 3 : 1);

// prices we pay, in micro-dollars per character
const AZURE_PER_CHAR = 15; // $15 per million
const elevenPerChar = () => (/(flash|turbo)/.test(elevenModel()) ? 50 : 100); // ~$0.05 / $0.10 per thousand, with headroom
const elevenModel = () => process.env.ELEVENLABS_MODEL || "eleven_flash_v2_5";

// ───────── text ─────────

const ABBREV = /(?:\b(?:et al|e\.g|i\.e|cf|vs|etc|Fig|Figs|Eq|Eqs|Tab|No|Nos|Vol|pp|p|Dr|Mr|Mrs|Ms|Prof|St|approx|ca|resp|al|Inc|Ltd|Jr|Sr|ed|eds|Ch|Sec)\.)$/i;

/** Splits text into sentences, returning where each starts. Abbreviations and decimals don't end a sentence. */
export function sentenceStarts(text: string): number[] {
  const starts = [0];
  const re = /[.!?]["'”’)\]]*\s+(?=["'“‘(\[]?[A-Z0-9])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 12), m.index + 1);
    if (ABBREV.test(before) || /\b[A-Z]\.$/.test(before)) continue; // "J. Smith", "et al."
    const upto = text.slice(0, m.index);
    if ((upto.match(/⟦/g)?.length ?? 0) > (upto.match(/⟧/g)?.length ?? 0)) continue; // inside a citation
    const at = m.index + m[0].length;
    if (at < text.length && at - starts[starts.length - 1] > 12) starts.push(at);
  }
  return starts;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Applies the paper's pronunciation list (whole words only). */
export function speakable(text: string, pron: Pron[]) {
  let out = text;
  for (const { term, say } of pron) {
    if (!term || !say || term.length < 2) continue;
    out = out.replace(new RegExp(`(?<![\\w-])${escapeRe(term)}(?![\\w-])`, "g"), say);
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Citations are kept in the script as markers. The written citation is shown on screen; the
 * part after "|" is how a narrator would say it in that spot, written for the sentence:
 *   ⟦c:Mensah & Owusu, 2019|, as Mensah and Owusu found in 2019⟧   a parenthetical citation
 *   ⟦y:2008|, writing in 2008,⟧                                     the year of a narrative citation ("Adepoju ⟦y:…⟧ argued")
 *   ⟦n:12|, as Smith and colleagues showed in 2018⟧                 a numbered reference, resolved from the reference list
 * Each listener chooses: natural (the narrator's wording), full, names only, or off.
 */
export const CITE_RE = /\s?⟦([cyn]):([^⟧|]{0,600})(?:\|([^⟧]{0,400}))?⟧/g;

const spokenNames = (s: string) =>
  s
    .replace(/\bet al\.?/gi, "and colleagues")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\b(19|20)\d{2}[a-z]?\b/g, "")
    .replace(/\b(p|pp)\.\s*[\d–-]+/g, "")
    .replace(/\b(e\.g\.|see|cf\.)\s*/gi, "")
    .replace(/\bin press\b|\bn\.d\./gi, "")
    .replace(/[,\s]+$/g, "")
    .replace(/^[,\s]+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

const fullForm = (p: string) =>
  p
    .replace(/\bet al\.?/gi, "and colleagues")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\bpp?\.\s*([\d–-]+)/g, (_m, x: string) => `page${/[–-]/.test(x) ? "s" : ""} ${x.replace(/[–-]/, " to ")}`)
    .replace(/\s{2,}/g, " ")
    .trim();

/** How a citation is said in each mode. `spoken` is the narrator's wording written for this spot. */
export function sayCitation(type: string, body: string, mode: CiteMode, spoken?: string) {
  if (mode === "off") return "";
  const b = body.trim();
  if (mode === "natural") {
    const sp = spoken?.trim();
    if (sp) return /^[,;:—–-]/.test(sp) ? sp : ` ${sp}`;
    // no wording written for it: a plain spoken form that still keeps names and years
    if (type === "y") return ` (${b})`;
    if (type === "n") return ` (reference${/[–,-]/.test(b) ? "s" : ""} ${b.replace(/[–-]/g, " to ")})`;
    return `, according to ${b.split(/\s*;\s*/).filter(Boolean).map(fullForm).join("; and ")},`;
  }
  if (type === "n") return mode === "full" ? ` (reference${/[–,-]/.test(b) ? "s" : ""} ${b.replace(/[–-]/g, " to ").replace(/,\s*/g, ", ")})` : "";
  if (type === "y") return mode === "full" ? ` (${b})` : "";
  const parts = b.split(/\s*;\s*/).filter(Boolean);
  if (mode === "full") return ` (${parts.map(fullForm).join("; ")})`;
  const names = [...new Set(parts.map(spokenNames).filter(Boolean))];
  if (!names.length) return "";
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} others`] : names;
  return ` (${shown.join("; ")})`;
}

/** The text to speak, with citations said as the listener chose. */
export function withCitations(text: string, mode: CiteMode) {
  return text
    .replace(CITE_RE, (_m, t: string, b: string, sp?: string) => sayCitation(t, b, mode, sp))
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/,\s*([.;:!?])/g, "$1")
    .replace(/,\s*,/g, ",")
    .replace(/\s{2,}/g, " ");
}

/** The citation as written, for the screen. */
export const writtenCitation = (type: string, body: string) => (type === "n" ? `[${body.trim()}]` : `(${body.trim()})`);

/** The text without any citation markers: for checks and summaries. */
export const plainText = (text: string) => withCitations(text, "off");

/**
 * Removes what a listener never wants read: running headers and footers (lines repeated across
 * pages), bare page numbers, and words split across lines. Returns the pages and the reference list.
 */
export function precleanPages(pages: string[]) {
  const norm = (l: string) => l.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  const seen = new Map<string, number>();
  for (const p of pages) for (const l of new Set(p.split("\n").map(norm))) if (l.length > 2 && l.length < 160) seen.set(l, (seen.get(l) ?? 0) + 1);
  const repeated = (l: string) => pages.length >= 3 && (seen.get(norm(l)) ?? 0) >= Math.max(3, Math.ceil(pages.length * 0.3));
  const junk = (l: string) => /^\s*(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?\s*$/i.test(l) || /^\s*(downloaded from|this content downloaded|all use subject to|©|copyright \d{4})/i.test(l);
  const cleaned = pages.map((p) =>
    p
      .split("\n")
      .filter((l) => !repeated(l) && !junk(l))
      .join("\n")
      .replace(/([A-Za-z])-\n([a-z])/g, "$1$2") // "reli-\nability" → "reliability"
      .replace(/[ \t]+\n/g, "\n")
      .trim(),
  );
  // the reference list: from a "References" heading in the second half of the paper to the end
  let refsAt: { page: number; index: number } | null = null;
  const head = /^\s*(references|reference list|bibliography|works cited|literature cited|sources)\s*:?\s*$/im;
  for (let i = cleaned.length - 1; i >= Math.floor(cleaned.length / 3); i--) {
    const m = head.exec(cleaned[i]);
    if (m) {
      refsAt = { page: i, index: m.index };
      break;
    }
  }
  let references = "";
  const body = [...cleaned];
  if (refsAt) {
    references = [cleaned[refsAt.page].slice(refsAt.index), ...cleaned.slice(refsAt.page + 1)].join("\n");
    body[refsAt.page] = cleaned[refsAt.page].slice(0, refsAt.index);
    for (let i = refsAt.page + 1; i < body.length; i++) body[i] = "";
  }
  return { pages: body, references: references.slice(0, 60_000) };
}

/** Groups pages into windows of about WINDOW_CHARS for the script writer. */
export function windows(pages: string[]) {
  const out: { from: number; to: number; text: string }[] = [];
  let cur: { from: number; to: number; text: string } | null = null;
  pages.forEach((p, i) => {
    if (!p.trim()) return;
    const piece = `[[page ${i + 1}]]\n${p}`;
    if (cur && cur.text.length + piece.length > WINDOW_CHARS) {
      out.push(cur);
      cur = null;
    }
    if (!cur) cur = { from: i + 1, to: i + 1, text: "" };
    cur.text += (cur.text ? "\n" : "") + piece;
    cur.to = i + 1;
  });
  if (cur) out.push(cur);
  // a single huge page still has to fit
  return out.flatMap((w) => {
    if (w.text.length <= WINDOW_CHARS * 1.6) return [w];
    const parts: typeof out = [];
    for (let i = 0; i < w.text.length; i += WINDOW_CHARS) parts.push({ ...w, text: w.text.slice(i, i + WINDOW_CHARS) });
    return parts;
  });
}

/** Splits a block into paragraph-sized chunks at sentence ends. */
export function chunkText(text: string, max = CHUNK_CHARS): string[] {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t ? [t] : [];
  const starts = sentenceStarts(t);
  const sents = starts.map((s, i) => t.slice(s, starts[i + 1] ?? t.length).trim());
  const out: string[] = [];
  let cur = "";
  for (const s of sents) {
    if (cur && cur.length + s.length + 1 > max) {
      out.push(cur);
      cur = "";
    }
    if (s.length > max * 1.5) {
      // a run-on "sentence" (a table read out, for instance): split at commas or spaces
      for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max));
      continue;
    }
    cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) out.push(cur);
  return out;
}

/** How much of a block's wording comes from the source: guards against the script drifting into paraphrase. */
export function overlap(block: string, source: string) {
  const words = (s: string) => s.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  const src = new Set(words(source));
  const w = words(block);
  if (w.length < 8) return 1;
  return w.filter((x) => src.has(x)).length / w.length;
}

// ───────── Claude: the speakable script ─────────

const SCRIPT_SYSTEM = `You prepare academic articles to be listened to, like a professional audiobook narrator's script editor. You keep the authors' own words: you do not summarise, shorten or paraphrase the body text. You only change what does not work when spoken.`;

const SCRIPT_RULES = `Turn this part of the article into a script for listening. Rules:
- Keep every sentence of the body text in the authors' words and order. Do not summarise or skip body text.
- Fix reading order if columns or boxes are interleaved, and join sentences broken across pages.
- Nothing in the article is left out: only page furniture (running headers and footers, page numbers, "Downloaded from…" and licence lines repeated on every page) is dropped.
- Keep every in-text citation, as a marker in the exact spot where it was: ⟦TYPE:WRITTEN|SPOKEN⟧. WRITTEN is the citation copied exactly. SPOKEN is how a skilled narrator would say it at that point so the sentence flows, always with the authors AND the year, written to replace the citation in that spot (include the comma it needs):
  · parenthetical: "Mobility is constrained (Mensah & Owusu, 2019; Lee et al., 2020, p. 4)." → "Mobility is constrained ⟦c:Mensah & Owusu, 2019; Lee et al., 2020, p. 4|, as Mensah and Owusu found in 2019, and Lee and colleagues in 2020⟧." Vary the wording naturally (as … found / showed / argued / reported; according to …; see …) to suit the claim; for an organisation: ", according to the Ghana Statistical Service, 2021".
  · narrative: "Adepoju (2008) argued" → "Adepoju ⟦y:2008|, writing in 2008,⟧ argued"; "In Mensah's (2019) study" → "In Mensah's ⟦y:2019|2019⟧ study".
  · numbered ("[12]", "[3–5]", superscripts): ⟦n:12|…⟧ where SPOKEN names the authors and year from the reference list below if it is given ("[12]" → ⟦n:12|, as Smith and colleagues showed in 2018⟧); without a reference list, SPOKEN is ", reference 12".
  · four or more works in one citation: name the first two with years, then "and others" or "and 3 other studies".
- Footnote and endnote markers in the text are dropped (the footnotes themselves are kept, kind "footnote").
- Links and DOIs: say "a link to" and the site, e.g. "a link to doi.org" or "a link to the World Bank website"; emails: "the corresponding author's email address".
- The opening: blocks of kind "front": first one announcing the article the way a narrator would ("Rainfall and Staying. By Ama Mensah and Kofi Owusu, University of Ghana. Published in Climate and Development, 2021."), then the keywords if any ("Keywords: …"). Correspondence details as one short front block.
- Acknowledgements, funding, conflict-of-interest, author contributions, data availability and ethics statements are kind "backmatter", kept in full.
- Say symbols and statistics in words: "p < .05" → "p less than point zero five"; "n = 214" → "n equals 214"; "β = 0.32" → "beta equals 0.32"; "95% CI [1.2, 3.4]" → "95 percent confidence interval, 1.2 to 3.4"; "R²" → "R squared"; "χ²(3)" → "chi-square with 3 degrees of freedom"; "±" → "plus or minus"; "e.g." → "for example"; "i.e." → "that is"; "et al." → "and colleagues"; "vs." → "versus"; "~" → "about"; "×" → "times".
- Expand an acronym the first time it appears in this part if the text defines it: "the Ghana Living Standards Survey, GLSS".
- Headings: each section or subsection heading is its own block of kind "heading", with the heading text only (no numbering like "2.1").
- Tables: one block of kind "table" that says what the table shows and its key numbers in two to five spoken sentences, starting "Table 2 shows". Never read cells one by one.
- Figures: one block of kind "figure" starting "Figure 1:" with the caption, plus what the text says the figure shows.
- Equations: one block of kind "equation" that says the equation in words ("Y equals beta zero plus beta one times X, plus an error term"); for long ones, say what it models.
- The abstract is kind "abstract". Footnotes, if present, are kind "footnote", placed after the paragraph they belong to.
- Give each block the page it starts on (from the [[page N]] markers).
Also list names and terms a text-to-speech voice is likely to mispronounce (author names, places, acronyms read as letters or as words, technical terms) with a plain respelling: {"term":"Nkrumah","say":"en-KROO-mah"}, {"term":"GLSS","say":"G L S S"}. At most 15; skip common words.`;

type RawBlock = { kind?: string; text?: string; page?: number };
type ScriptPart = { title?: string; authors?: string; year?: number; blocks?: RawBlock[]; pron?: { term?: string; say?: string }[] };

/** Whether the article cites by number ([12], [3–5]): then the reference list is needed to say who. */
export const numbered = (text: string) => (text.match(/\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\]/g)?.length ?? 0) >= 5;

export async function writeScript(w: { from: number; to: number; text: string }, first: boolean, references?: string): Promise<ScriptPart> {
  return claudeJson<ScriptPart>(
    SCRIPT_SYSTEM,
    `${SCRIPT_RULES}\n\n${references ? `Reference list (to name the authors of numbered citations):\n${references.slice(0, 18_000)}\n\n` : ""}${first ? "This is the start of the article. Also give its title, authors (as a short string, e.g. \"Mensah, Owusu and Boateng\") and year.\n" : "This part continues the article: start with body blocks if it begins mid-section.\n"}Return JSON only: {${first ? '"title":"","authors":"","year":2021,' : ""}"blocks":[{"kind":"front|heading|abstract|body|table|figure|equation|footnote|backmatter","text":"…","page":${w.from}}],"pron":[{"term":"","say":""}]}\n\nArticle text (pages ${w.from} to ${w.to}):\n${w.text}`,
    12000,
  );
}

const SUMMARY_SYSTEM = `You are a science communicator who writes short spoken briefings of academic articles for busy researchers. You state only what the article says, attribute claims to the authors, and never invent numbers.`;

export async function writeSummary(title: string, script: string) {
  const out = await claudeJson<{ text?: string }>(
    SUMMARY_SYSTEM,
    `Write a spoken briefing of about 600 to 750 words (about five minutes) of this article, "${title}". Plain spoken English, no lists or headings, no citations or symbols (say statistics in words). Cover, in this order: the question and why it matters; the design, data and sample; the main findings with the key numbers; what the authors conclude; the limitations they note; and one sentence on who should read the full paper. Return JSON only: {"text":"…"}\n\nArticle script:\n${script.slice(0, 70_000)}`,
    2500,
  );
  const text = (out.text ?? "").trim();
  if (text.length < 200) throw new ListenError("The key-findings briefing couldn't be written. Try again.");
  return text;
}

// ───────── documents ─────────

export async function listDocs(db: DB, ownerId: string) {
  return (await db.select().from(listenDocs).where(eq(listenDocs.ownerId, ownerId)).orderBy(desc(listenDocs.updatedAt))).map(asDoc);
}

export async function getDoc(db: DB, ownerId: string, id: string) {
  const [d] = await db.select().from(listenDocs).where(and(eq(listenDocs.id, id), eq(listenDocs.ownerId, ownerId)));
  return d ? asDoc(d) : null;
}

async function mustOwn(db: DB, ownerId: string, id: string) {
  const d = await getDoc(db, ownerId, id);
  if (!d) throw new ListenError("Article not found.");
  return d;
}

export async function listChunks(db: DB, docId: string, track = "paper") {
  return db.select().from(listenChunks).where(and(eq(listenChunks.docId, docId), eq(listenChunks.track, track))).orderBy(asc(listenChunks.n));
}

const looksPdf = (b: Uint8Array) => new TextDecoder().decode(b.slice(0, 1024)).includes("%PDF");

/** Stores a PDF and creates the article; the script is written in the background (runDoc). */
export async function createDoc(db: DB, ownerId: string, bytes: Uint8Array, name: string, source: { kind: "upload" | "find" | "lit"; ref?: string; title?: string; authors?: string; year?: number } = { kind: "upload" }) {
  if (!looksPdf(bytes)) throw new ListenError("That file isn't a PDF.");
  if (bytes.byteLength > MAX_PDF) throw new ListenError("That PDF is larger than 40 MB.");
  const title = (source.title || name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ")).trim().slice(0, 300) || "Untitled article";
  const [d] = await db
    .insert(listenDocs)
    .values({ ownerId, title, authors: source.authors?.slice(0, 300), year: source.year, source: source.kind, sourceRef: source.ref })
    .returning({ id: listenDocs.id });
  const key = `listen/${d.id}/article.pdf`;
  await putAudio(db, key, bytes, "application/pdf");
  await db.update(listenDocs).set({ pdfKey: key }).where(eq(listenDocs.id, d.id));
  return d.id;
}

export async function deleteDoc(db: DB, ownerId: string, id: string) {
  await mustOwn(db, ownerId, id);
  await deleteAudioPrefix(db, `listen/${id}/`).catch(() => undefined);
  await db.delete(listenDocs).where(eq(listenDocs.id, id));
}

export async function renameDoc(db: DB, ownerId: string, id: string, title: string) {
  await mustOwn(db, ownerId, id);
  const t = title.trim().slice(0, 300);
  if (!t) throw new ListenError("Give the article a title.");
  await db.update(listenDocs).set({ title: t }).where(eq(listenDocs.id, id));
}

const clean = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

export async function saveSettings(db: DB, ownerId: string, id: string, s: Settings) {
  const d = await mustOwn(db, ownerId, id);
  const next: Settings = { ...d.settings };
  if (s.voice !== undefined && voiceById(s.voice)) next.voice = s.voice;
  if (s.speed !== undefined) next.speed = Math.min(3, Math.max(0.5, Math.round(Number(s.speed) * 20) / 20)) || 1;
  if (s.cite !== undefined && CITE_MODES.includes(s.cite)) next.cite = s.cite;
  if (s.skip !== undefined) next.skip = s.skip.filter((k) => KINDS.includes(k) && k !== "heading" && k !== "body");
  await db.update(listenDocs).set({ settings: next }).where(eq(listenDocs.id, id));
  return next;
}

export async function savePosition(db: DB, ownerId: string, id: string, pos: { track: string; n: number; at: number }) {
  const n = Math.max(0, Math.round(Number(pos.n)) || 0);
  const at = Math.max(0, Math.round(Number(pos.at)) || 0);
  await db
    .update(listenDocs)
    .set({ position: { track: pos.track === "summary" ? "summary" : "paper", n, at } })
    .where(and(eq(listenDocs.id, id), eq(listenDocs.ownerId, ownerId)));
}

export async function setPron(db: DB, ownerId: string, id: string, list: { term: string; say: string }[]) {
  await mustOwn(db, ownerId, id);
  const pron = list.map((p) => ({ term: clean(p.term, 80), say: clean(p.say, 120) })).filter((p) => p.term && p.say).slice(0, 60);
  await db.update(listenDocs).set({ pron }).where(eq(listenDocs.id, id));
  // audio already made used the old pronunciations: drop it so it's spoken again
  const chunks = await db.select({ id: listenChunks.id }).from(listenChunks).where(eq(listenChunks.docId, id));
  if (chunks.length) await db.delete(listenAudio).where(inArray(listenAudio.chunkId, chunks.map((c) => c.id)));
  await db.update(listenDocs).set({ full: {} }).where(eq(listenDocs.id, id));
  return pron;
}

// ───────── writing the script (background) ─────────

const RUNNING = new Set<string>();

async function claim(db: DB, id: string) {
  const stale = new Date(Date.now() - STALE_MS);
  const [d] = await db
    .update(listenDocs)
    .set({ runningAt: new Date() })
    .where(and(eq(listenDocs.id, id), or(isNull(listenDocs.runningAt), lt(listenDocs.runningAt, stale))))
    .returning();
  return d ? asDoc(d) : null;
}

export type Deps = { script?: typeof writeScript; summary?: typeof writeSummary; tts?: typeof synthesize };

/** Reads the PDF and writes the script, a part at a time; the first part is ready to play within a minute. */
export async function runDoc(db: DB, id: string, deps: Deps = {}) {
  if (RUNNING.has(id)) return;
  RUNNING.add(id);
  try {
    const d = await claim(db, id);
    if (!d || d.status !== "processing" || !d.pdfKey) return;
    const [owner] = await db.select({ id: users.id, roles: users.roles }).from(users).where(eq(users.id, d.ownerId));
    if (!owner) return;
    const file = await getAudio(db, d.pdfKey);
    if (!file) throw new ListenError("The PDF couldn't be found. Upload it again.");
    let pages: string[];
    try {
      pages = (await readPdf(file.bytes)).pages;
    } catch {
      throw new ListenError("That PDF couldn't be opened. It may be damaged or password-protected.");
    }
    if (pages.join("").replace(/\s/g, "").length < 600)
      throw new ListenError("This PDF has almost no text to read: it's probably a scan (photos of pages). Upload a PDF with selectable text.");
    const { pages: body, references } = precleanPages(pages);
    const wins = windows(body);
    const refsForScript = numbered(body.join("\n")) ? references : undefined;
    // where to carry on from, if a run stopped part way
    const have = await listChunks(db, id);
    const doneParts = d.progress.done ?? 0;
    let n = have.length ? have[have.length - 1].n + 1 : 0;
    const sections: Section[] = [...d.sections];
    const pronMap = new Map(d.pron.map((p) => [p.term.toLowerCase(), p]));
    let section = sections.length ? sections.length - 1 : 0;
    if (!sections.length) sections.push({ title: "Opening", n: 0, kind: "start" });
    await db.update(listenDocs).set({ pages: pages.length, progress: { done: doneParts, total: wins.length } }).where(eq(listenDocs.id, id));

    const save = async (w: (typeof wins)[number], part: ScriptPart, first: boolean) => {
      if (first) {
        const meta: Partial<typeof listenDocs.$inferInsert> = {};
        if (part.title && part.title.length > 8 && d.source === "upload") meta.title = clean(part.title, 300);
        if (part.authors && !d.authors) meta.authors = clean(part.authors, 300);
        const y = Math.round(Number(part.year));
        if (y > 1800 && y < 2100 && !d.year) meta.year = y;
        if (Object.keys(meta).length) await db.update(listenDocs).set(meta).where(eq(listenDocs.id, id));
      }
      const rows: (typeof listenChunks.$inferInsert)[] = [];
      for (const b of part.blocks ?? []) {
        const kind = (KINDS.includes(b.kind as Kind) && b.kind !== "summary" && b.kind !== "references" ? b.kind : "body") as Kind;
        const text = clean(b.text, 20_000);
        if (!text) continue;
        // body text must stay the authors' words: a block that drifts into paraphrase is a sign of invention
        if ((kind === "body" || kind === "abstract") && overlap(plainText(text), w.text) < 0.55) continue;
        const page = Math.round(Number(b.page)) || w.from;
        if (kind === "heading") {
          const title = text.replace(/^[\dIVX]+(\.\d+)*\.?\s+/, "").slice(0, 200);
          // a heading repeated by the next part (continuing a section) isn't a new section
          if (sections[sections.length - 1]?.title.toLowerCase() === title.toLowerCase()) continue;
          sections.push({ title, n, kind: /abstract/i.test(title) ? "abstract" : /method|data|design|material/i.test(title) ? "methods" : /result|finding/i.test(title) ? "results" : /discussion|conclusion/i.test(title) ? "discussion" : /introduction|background/i.test(title) ? "introduction" : "section" });
          section = sections.length - 1;
          rows.push({ docId: id, track: "paper", n: n++, section, kind, text: title, page });
          continue;
        }
        for (const piece of chunkText(text)) rows.push({ docId: id, track: "paper", n: n++, section, kind, text: piece, page });
      }
      if (rows.length) await db.insert(listenChunks).values(rows);
      for (const p of part.pron ?? []) {
        const term = clean(p.term, 80);
        const say = clean(p.say, 120);
        if (term && say && !pronMap.has(term.toLowerCase()) && pronMap.size < 40) pronMap.set(term.toLowerCase(), { term, say });
      }
    };

    for (let i = doneParts; i < wins.length; ) {
      // the first part alone, so listening can start quickly; then three at a time
      const batch = i === 0 ? [0] : [i, i + 1, i + 2].filter((k) => k < wins.length);
      const parts = await metered(db, owner, "listen", "listen.script", () => Promise.all(batch.map((k) => (deps.script ?? writeScript)(wins[k], k === 0, refsForScript))));
      for (const [j, part] of parts.entries()) await save(wins[batch[j]], part, batch[j] === 0);
      i += batch.length;
      await db
        .update(listenDocs)
        .set({ sections, pron: [...pronMap.values()], progress: { done: i, total: wins.length }, runningAt: new Date() })
        .where(eq(listenDocs.id, id));
    }
    if (references.trim()) {
      sections.push({ title: "References", n, kind: "references" });
      const refRows = chunkText(references.replace(/^\s*\w+[^\n]*\n/, ""), 2000).map((t) => ({ docId: id, track: "paper", n: n++, section: sections.length - 1, kind: "references", text: t }));
      if (refRows.length) await db.insert(listenChunks).values(refRows);
    }
    if (n === 0) throw new ListenError("No readable text was found in this PDF.");
    await db.update(listenDocs).set({ status: "ready", sections, pron: [...pronMap.values()], error: null, runningAt: null }).where(eq(listenDocs.id, id));
  } catch (err) {
    const known = err instanceof ListenError || err instanceof QuotaError || err instanceof QualError;
    if (!known) console.error("listen run", id, err);
    await db
      .update(listenDocs)
      .set({ error: known ? (err as Error).message : "Preparing the article stopped unexpectedly. Click Try again.", runningAt: null, ...(err instanceof ListenError ? { status: "failed" } : {}) })
      .where(eq(listenDocs.id, id));
  } finally {
    RUNNING.delete(id);
    await db.update(listenDocs).set({ runningAt: null }).where(eq(listenDocs.id, id)).catch(() => undefined);
  }
}

/** Clears a stopped run's error so the background run carries on. */
export async function retryDoc(db: DB, ownerId: string, id: string) {
  const d = await mustOwn(db, ownerId, id);
  if (d.status === "failed") {
    // start over: drop what was written
    await db.delete(listenChunks).where(eq(listenChunks.docId, id));
    await db.update(listenDocs).set({ status: "processing", sections: [], progress: {}, error: null }).where(eq(listenDocs.id, id));
  } else await db.update(listenDocs).set({ error: null }).where(eq(listenDocs.id, id));
}

/** Prepares the article again from the PDF (after an improvement to how articles are prepared). Notes stay. */
export async function rebuildDoc(db: DB, ownerId: string, id: string) {
  await mustOwn(db, ownerId, id);
  await db.delete(listenChunks).where(eq(listenChunks.docId, id));
  await deleteAudioPrefix(db, `listen/${id}/a/`).catch(() => undefined);
  await db.update(listenDocs).set({ status: "processing", sections: [], progress: {}, error: null, summary: "none", full: {}, position: {} }).where(eq(listenDocs.id, id));
}

/** Whether the background run should be (re)started: processing, no error, nobody holding it. */
export const needsRun = (d: Doc) => d.status === "processing" && !d.error && (!d.runningAt || Date.now() - d.runningAt.getTime() > STALE_MS);

// ───────── key findings ─────────

export async function makeSummary(db: DB, owner: { id: string; roles: string[] }, id: string, deps: Deps = {}) {
  const d = await mustOwn(db, owner.id, id);
  if (d.status !== "ready") throw new ListenError("Wait until the article is ready.");
  if (d.summary === "ready") return;
  await db.update(listenDocs).set({ summary: "making" }).where(eq(listenDocs.id, id));
  try {
    const chunks = (await listChunks(db, id)).filter((c) => c.kind !== "references" && c.kind !== "footnote");
    const script = chunks.map((c) => (c.kind === "heading" ? `\n## ${c.text}\n` : withCitations(c.text, "natural"))).join("\n");
    const text = await metered(db, owner, "listen", "listen.summary", () => (deps.summary ?? writeSummary)(d.title, script));
    await db.delete(listenChunks).where(and(eq(listenChunks.docId, id), eq(listenChunks.track, "summary")));
    const rows = chunkText(text).map((t, n) => ({ docId: id, track: "summary", n, section: 0, kind: "summary", text: t }));
    await db.insert(listenChunks).values(rows);
    await db.update(listenDocs).set({ summary: "ready" }).where(eq(listenDocs.id, id));
  } catch (err) {
    await db.update(listenDocs).set({ summary: "none" }).where(eq(listenDocs.id, id));
    throw err;
  }
}

// ───────── voices: speaking a chunk ─────────

export type Spoken = { bytes: Uint8Array; ms: number; marks: { c: number; t: number }[] };

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Speaks text in a voice. `starts` are sentence offsets in the text, timed in the result for highlighting. */
export async function synthesize(voice: Voice, text: string, starts: number[], ctx: { prev?: string; next?: string } = {}): Promise<Spoken> {
  if (voice.provider === "eleven") {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice.ref}/with-timestamps?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "content-type": "application/json", "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "" },
      body: JSON.stringify({ text, model_id: elevenModel(), previous_text: ctx.prev?.slice(-300), next_text: ctx.next?.slice(0, 300), voice_settings: { stability: 0.55, similarity_boost: 0.75, speed: 1 } }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      console.error("elevenlabs", res.status, (await res.text().catch(() => "")).slice(0, 300));
      throw new ListenError(res.status === 401 || res.status === 402 ? "Studio voices are unavailable right now. Choose a Standard voice." : "The voice service is busy. Try again in a moment.");
    }
    const data = (await res.json()) as { audio_base64: string; alignment?: { character_start_times_seconds?: number[]; character_end_times_seconds?: number[] } };
    const bytes = new Uint8Array(Buffer.from(data.audio_base64, "base64"));
    const st = data.alignment?.character_start_times_seconds ?? [];
    const end = data.alignment?.character_end_times_seconds ?? [];
    const ms = Math.round(((end[end.length - 1] ?? bytes.byteLength / 16_000) + 0.15) * 1000);
    recordCost(text.length * elevenPerChar());
    return { bytes, ms, marks: starts.map((c) => ({ c, t: Math.round((st[Math.min(c, st.length - 1)] ?? 0) * 1000) })) };
  }
  const v = voice.ref;
  const lang = v.slice(0, 5);
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}"><voice name="${v}"><prosody rate="0%">${xml(text)}</prosody></voice></speak>`;
  const res = await fetch(`https://${process.env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": process.env.AZURE_SPEECH_KEY ?? "", "content-type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3", "user-agent": "TheTrueScholars" },
    body: ssml,
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) {
    console.error("azure tts", res.status, (await res.text().catch(() => "")).slice(0, 300));
    throw new ListenError(res.status === 401 || res.status === 403 ? "Standard voices are unavailable right now." : "The voice service is busy. Try again in a moment.");
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const ms = Math.round((bytes.byteLength * 8) / 96); // 96 kbit/s constant bit rate
  recordCost(text.length * AZURE_PER_CHAR);
  // no timings from this service: spread sentence starts by length
  return { bytes, ms, marks: starts.map((c) => ({ c, t: Math.round((c / Math.max(1, text.length)) * ms) })) };
}

const LOCKS = new Map<string, Promise<unknown>>();

export type AudioInfo = { id: string; ms: number; marks: { c: number; t: number }[] };

/** The audio for one chunk in one voice: made (and counted) the first time, then served from the cache. */
/** Audio is cached per voice and per way of reading citations. */
export const audioKey = (voiceId: string, mode: CiteMode) => `${voiceId}~${mode}`;

export async function audioFor(db: DB, owner: { id: string; roles: string[] }, docId: string, track: string, n: number, voiceId: string, deps: Deps = {}): Promise<AudioInfo> {
  const d = await mustOwn(db, owner.id, docId);
  const voice = voiceById(voiceId);
  if (!voice) throw new ListenError("That voice isn't available. Choose another.");
  const mode: CiteMode = d.settings.cite ?? DEFAULT_CITE;
  const vkey = audioKey(voice.id, mode);
  const [chunk] = await db.select().from(listenChunks).where(and(eq(listenChunks.docId, docId), eq(listenChunks.track, track), eq(listenChunks.n, n)));
  if (!chunk) throw new ListenError("That part of the article isn't ready yet.");
  const cached = async () => (await db.select().from(listenAudio).where(and(eq(listenAudio.chunkId, chunk.id), eq(listenAudio.voice, vkey))))[0];
  const hit = await cached();
  if (hit) return { id: hit.id, ms: hit.ms, marks: hit.marks as AudioInfo["marks"] };
  const lockKey = `${chunk.id}:${vkey}`;
  const pending = LOCKS.get(lockKey);
  if (pending) {
    await pending.catch(() => undefined);
    const h = await cached();
    if (h) return { id: h.id, ms: h.ms, marks: h.marks as AudioInfo["marks"] };
  }
  const job = (async () => {
    // speak sentence by sentence through the pronunciation list, keeping where each sentence starts
    const starts = sentenceStarts(chunk.text);
    let speak = "";
    const at: number[] = [];
    for (const [i, s] of starts.entries()) {
      at.push(speak.length + (speak ? 1 : 0));
      speak += (speak ? " " : "") + speakable(withCitations(chunk.text.slice(s, starts[i + 1] ?? chunk.text.length), mode), d.pron);
    }
    if (chunk.kind === "heading") speak = speak.replace(/[.:]?$/, ".");
    const [prev] = await db.select({ text: listenChunks.text }).from(listenChunks).where(and(eq(listenChunks.docId, docId), eq(listenChunks.track, track), eq(listenChunks.n, n - 1)));
    const [next] = await db.select({ text: listenChunks.text }).from(listenChunks).where(and(eq(listenChunks.docId, docId), eq(listenChunks.track, track), eq(listenChunks.n, n + 1)));
    const spoken = await metered(db, owner, "listen", "listen.voice", async () => {
      const r = await (deps.tts ?? synthesize)(voice, speak, at, { prev: prev?.text, next: next?.text });
      countUnit("listen.minutes", (r.ms / 60_000) * minuteWeight(voice));
      return r;
    });
    // highlight positions are in the displayed text: map each sentence's start back
    const marks = spoken.marks.map((m, i) => ({ c: starts[i] ?? 0, t: m.t }));
    const key = `listen/${docId}/a/${chunk.id}-${vkey}.mp3`;
    await putAudio(db, key, spoken.bytes, "audio/mpeg");
    const [row] = await db
      .insert(listenAudio)
      .values({ chunkId: chunk.id, voice: vkey, key, ms: spoken.ms, marks })
      .onConflictDoUpdate({ target: [listenAudio.chunkId, listenAudio.voice], set: { key, ms: spoken.ms, marks } })
      .returning();
    return { id: row.id, ms: row.ms, marks };
  })();
  LOCKS.set(lockKey, job);
  try {
    return await job;
  } finally {
    LOCKS.delete(lockKey);
  }
}

export async function audioBytes(db: DB, ownerId: string, docId: string, audioId: string) {
  const [row] = await db
    .select({ key: listenAudio.key })
    .from(listenAudio)
    .innerJoin(listenChunks, eq(listenChunks.id, listenAudio.chunkId))
    .innerJoin(listenDocs, eq(listenDocs.id, listenChunks.docId))
    .where(and(eq(listenAudio.id, audioId), eq(listenDocs.id, docId), eq(listenDocs.ownerId, ownerId)));
  return row ? getAudio(db, row.key) : null;
}

// ───────── the whole paper as one MP3 ─────────

const skipOf = (d: Doc) => new Set<string>(d.settings.skip ?? DEFAULT_SKIP);

/** Speaks every remaining chunk (in the article's current settings) and joins them into one MP3. */
export async function makeFull(db: DB, owner: { id: string; roles: string[] }, docId: string, voiceId: string, deps: Deps = {}) {
  const d = await mustOwn(db, owner.id, docId);
  if (d.status !== "ready") throw new ListenError("Wait until the article is ready.");
  const voice = voiceById(voiceId);
  if (!voice) throw new ListenError("That voice isn't available.");
  const skip = skipOf(d);
  const fkey = audioKey(voice.id, d.settings.cite ?? DEFAULT_CITE);
  const chunks = (await listChunks(db, docId)).filter((c) => !skip.has(c.kind));
  const setFull = async (v: Doc["full"][string]) => {
    const [cur] = await db.select({ full: listenDocs.full }).from(listenDocs).where(eq(listenDocs.id, docId));
    await db.update(listenDocs).set({ full: { ...((cur?.full ?? {}) as Doc["full"]), [fkey]: v } }).where(eq(listenDocs.id, docId));
  };
  await setFull({ status: "making", done: 0, total: chunks.length });
  try {
    const parts: Uint8Array[] = [];
    let ms = 0;
    for (const [i, c] of chunks.entries()) {
      const a = await audioFor(db, owner, docId, "paper", c.n, voice.id, deps);
      const f = await audioBytes(db, owner.id, docId, a.id);
      if (f) parts.push(f.bytes);
      ms += a.ms;
      if (i % 5 === 4) await setFull({ status: "making", done: i + 1, total: chunks.length });
    }
    const total = parts.reduce((s, p) => s + p.byteLength, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.byteLength;
    }
    const key = `listen/${docId}/full-${fkey}.mp3`;
    await putAudio(db, key, out, "audio/mpeg");
    await setFull({ status: "ready", key, ms, done: chunks.length, total: chunks.length });
    await notify(db, { userId: owner.id, kind: "TOOL_ACCESS", title: "Your audio is ready", body: d.title.slice(0, 160), link: `/tools/listen/${docId}`, cta: "Listen or download" }).catch(() => undefined);
  } catch (err) {
    await setFull({ status: "failed", error: err instanceof ListenError || err instanceof QuotaError ? err.message : "Making the audio stopped. Try again." });
    if (!(err instanceof ListenError || err instanceof QuotaError)) console.error("listen full", docId, err);
  }
}

/** `key` is a voice and citation mode, as audioKey makes it. */
export async function fullBytes(db: DB, docId: string, key: string) {
  const [d] = await db.select({ full: listenDocs.full }).from(listenDocs).where(eq(listenDocs.id, docId));
  const f = ((d?.full ?? {}) as Doc["full"])[key];
  return f?.status === "ready" && f.key ? getAudio(db, f.key) : null;
}

// ───────── podcast feed ─────────

export async function feedToken(db: DB, userId: string) {
  const [f] = await db.select().from(listenFeeds).where(eq(listenFeeds.userId, userId));
  if (f) return f.token;
  const token = randomBytes(18).toString("base64url");
  await db.insert(listenFeeds).values({ userId, token }).onConflictDoNothing();
  const [again] = await db.select().from(listenFeeds).where(eq(listenFeeds.userId, userId));
  return again.token;
}

export async function resetFeed(db: DB, userId: string) {
  await db.delete(listenFeeds).where(eq(listenFeeds.userId, userId));
  return feedToken(db, userId);
}

export async function feedOwner(db: DB, token: string) {
  const [f] = await db.select({ userId: listenFeeds.userId }).from(listenFeeds).where(eq(listenFeeds.token, token));
  return f?.userId ?? null;
}

/** The private podcast feed: every article with a finished MP3, newest first. */
export async function feedXml(db: DB, token: string, base: string) {
  const userId = await feedOwner(db, token);
  if (!userId) return null;
  const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
  const docs = (await listDocs(db, userId)).filter((d) => Object.values(d.full).some((f) => f.status === "ready"));
  const items = docs
    .map((d) => {
      const [voice, f] = Object.entries(d.full).find(([, f]) => f.status === "ready")!;
      const url = `${base}/api/listen/feed/${token}/${d.id}?voice=${voice}`;
      const secs = Math.round((f.ms ?? 0) / 1000);
      return `<item><title>${xml(d.title)}</title><description>${xml([d.authors, d.year].filter(Boolean).join(", "))}</description><guid isPermaLink="false">${d.id}-${voice}</guid><pubDate>${d.updatedAt.toUTCString()}</pubDate><enclosure url="${xml(url)}" type="audio/mpeg" length="0"/><itunes:duration>${secs}</itunes:duration></item>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>${xml(`${u?.name ?? "My"} papers · The True Scholars`)}</title><link>${base}/tools/listen</link><description>Your articles from the Article Reader. Private: don't share this link.</description><itunes:block>Yes</itunes:block><language>en</language>${items}</channel></rss>`;
}

// ───────── notes ─────────

export async function addNote(db: DB, ownerId: string, docId: string, note: { track: string; n: number; quote?: string; text: string }) {
  await mustOwn(db, ownerId, docId);
  const text = clean(note.text, 4000);
  if (!text) throw new ListenError("Write a note first.");
  await db.insert(listenNotes).values({ docId, track: note.track === "summary" ? "summary" : "paper", n: Math.max(0, Math.round(note.n) || 0), quote: clean(note.quote, 600) || null, text });
}

export async function listNotes(db: DB, docId: string) {
  return db.select().from(listenNotes).where(eq(listenNotes.docId, docId)).orderBy(asc(listenNotes.track), asc(listenNotes.n), asc(listenNotes.createdAt));
}

export async function deleteNote(db: DB, ownerId: string, docId: string, noteId: string) {
  await mustOwn(db, ownerId, docId);
  await db.delete(listenNotes).where(and(eq(listenNotes.id, noteId), eq(listenNotes.docId, docId)));
}

export async function notesMarkdown(db: DB, ownerId: string, docId: string) {
  const d = await mustOwn(db, ownerId, docId);
  const notes = await listNotes(db, docId);
  const chunks = new Map((await db.select().from(listenChunks).where(eq(listenChunks.docId, docId))).map((c) => [`${c.track}:${c.n}`, c]));
  const lines = [`# Notes: ${d.title}`, "", [d.authors, d.year].filter(Boolean).join(", "), ""];
  for (const n of notes) {
    const c = chunks.get(`${n.track}:${n.n}`);
    const sec = c && n.track === "paper" ? d.sections[c.section]?.title : "Key findings";
    lines.push(`## ${sec ?? "Note"}${c?.page ? ` (p. ${c.page})` : ""}`);
    if (n.quote) lines.push(`> ${n.quote}`);
    lines.push("", n.text, "");
  }
  return lines.join("\n");
}

/** How far through someone is, for the library list. */
export async function libraryStats(db: DB, ids: string[]) {
  if (!ids.length) return new Map<string, { chunks: number }>();
  const rows = await db
    .select({ docId: listenChunks.docId, chunks: sql<number>`count(*)::int` })
    .from(listenChunks)
    .where(and(inArray(listenChunks.docId, ids), eq(listenChunks.track, "paper")))
    .groupBy(listenChunks.docId);
  return new Map(rows.map((r) => [r.docId, { chunks: r.chunks }]));
}
