/**
 * Literature Retrieval: from a research question to a folder of relevant papers.
 *
 * 1. Plan: Claude turns the question into search queries, a year range and inclusion/exclusion
 *    criteria; the client edits and approves them and says how many papers they want (1–50).
 * 2. Search: OpenAlex and Europe PMC (which covers PubMed) through their public APIs. Never Google
 *    Scholar scraping, never pirate sites: only legal open-access copies are downloaded.
 * 3. Screen: titles and abstracts are scored against the criteria.
 * 4. Fetch and read: the best candidates are downloaded where a free copy exists (OpenAlex, Europe
 *    PMC, Unpaywall), read in full, and judged include / maybe / exclude with a breakdown whose quote is
 *    checked against the PDF's text.
 * 5. Papers that look relevant but have no free copy go to the admin's retrieval queue, labelled
 *    with the project and the client, to be uploaded by hand.
 */

import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import type { DB } from "@/db";
import { findPapers, findProjects, users } from "@/db/schema";
import { readPdf } from "./lit";
import { notify } from "./notifications";
import { claudeJson, findQuote } from "./qualAnalysis";
import { QualError } from "./qual";
import { deleteAudioPrefix, getAudio, putAudio } from "./qualStorage";
import { QuotaError, countUnit, metered } from "./usage";
import { AI_PAUSED } from "./aiOutage";

export class FindError extends Error {}

export const MAX_TARGET = 50;
const MAX_CANDIDATES = 600; // per search round
const MAX_ROUNDS = 3; // the first search, then up to two broader ones when papers run short
const MAX_PDF_BYTES = 30 * 1024 * 1024;
const STALE_MS = 10 * 60_000;
const CONTACT = "hello@thetruescholars.com";
const UA = `TheTrueScholars/1.0 (+https://thetruescholars.com; mailto:${CONTACT})`;

export type FindPlan = { queries: string[]; keywords: string[]; yearFrom?: number; yearTo?: number; include: string[]; exclude: string[]; more?: string[]; rounds?: number };
export type FindBreakdown = {
  reason: string;
  aim?: string;
  design?: string;
  sample?: string;
  setting?: string;
  findings?: string;
  relevance?: string;
  limitations?: string;
  quote?: string;
  page?: number;
};
export type Progress = { found?: number; screened?: number; kept?: number; tried?: number; downloaded?: number; included?: number; maybe?: number; closed?: number; requested?: number; note?: string };

export type Project = typeof findProjects.$inferSelect & { plan: FindPlan | null; progress: Progress };
export type Paper = typeof findPapers.$inferSelect & { authors: string[]; pdfUrls: string[]; breakdown: FindBreakdown | null };

const asProject = (p: typeof findProjects.$inferSelect): Project => ({ ...p, plan: (p.plan as FindPlan | null) ?? null, progress: (p.progress ?? {}) as Progress });
const asPaper = (p: typeof findPapers.$inferSelect): Paper => ({ ...p, authors: (p.authors ?? []) as string[], pdfUrls: (p.pdfUrls ?? []) as string[], breakdown: (p.breakdown as FindBreakdown | null) ?? null });

// ───────── projects and plans ─────────

export async function createProject(db: DB, ownerId: string, question: string, target: number) {
  const q = question.trim().slice(0, 1500);
  if (q.length < 15) throw new FindError("Write your research question in a full sentence, so the search knows what to look for.");
  const n = Math.round(Number(target));
  if (!(n >= 1 && n <= MAX_TARGET)) throw new FindError(`Choose between 1 and ${MAX_TARGET} papers.`);
  const title = q.replace(/\s+/g, " ").replace(/[?.!]+$/, "").slice(0, 120);
  const [p] = await db.insert(findProjects).values({ ownerId, title, question: q, target: n }).returning({ id: findProjects.id });
  return p.id;
}

export async function listProjects(db: DB, ownerId: string) {
  return (await db.select().from(findProjects).where(eq(findProjects.ownerId, ownerId)).orderBy(desc(findProjects.updatedAt))).map(asProject);
}

export async function getProject(db: DB, ownerId: string, id: string) {
  const [p] = await db.select().from(findProjects).where(and(eq(findProjects.id, id), eq(findProjects.ownerId, ownerId)));
  return p ? asProject(p) : null;
}

async function mustOwn(db: DB, ownerId: string, id: string) {
  const p = await getProject(db, ownerId, id);
  if (!p) throw new FindError("Search not found.");
  return p;
}

export async function listPapers(db: DB, projectId: string) {
  return (await db.select().from(findPapers).where(eq(findPapers.projectId, projectId)).orderBy(desc(findPapers.screenScore), asc(findPapers.createdAt))).map(asPaper);
}

export async function deleteProject(db: DB, ownerId: string, id: string) {
  await mustOwn(db, ownerId, id);
  await deleteAudioPrefix(db, `find/${id}/`).catch(() => undefined);
  await db.delete(findProjects).where(eq(findProjects.id, id));
}

const str = (v: unknown, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const strs = (v: unknown, max: number, n = 200) => (Array.isArray(v) ? v.map((x) => str(x, n)).filter(Boolean).slice(0, max) : []);
const year = (v: unknown) => {
  const y = Math.round(Number(v));
  return y >= 1900 && y <= new Date().getUTCFullYear() + 1 ? y : undefined;
};

export function cleanPlan(raw: Partial<Record<keyof FindPlan, unknown>>): FindPlan {
  const plan: FindPlan = { queries: strs(raw.queries, 5, 250), keywords: strs(raw.keywords, 20, 80), include: strs(raw.include, 8), exclude: strs(raw.exclude, 8) };
  const a = year(raw.yearFrom);
  const b = year(raw.yearTo);
  if (a) plan.yearFrom = a;
  if (b) plan.yearTo = b;
  if (a && b && a > b) [plan.yearFrom, plan.yearTo] = [b, a];
  return plan;
}

const PLAN_SYSTEM = `You are an academic librarian who designs literature searches. You write searches for the OpenAlex and Europe PMC databases (plain keyword searches; quotes for phrases; OR between synonyms).`;

/** Proposes queries, keywords, years and criteria from the research question. */
export async function proposePlan(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  if (p.planApproved) throw new FindError("The search plan is already approved.");
  const out = await claudeJson<Partial<Record<keyof FindPlan, unknown>>>(
    PLAN_SYSTEM,
    `Research question: ${p.question}\n\nPropose a search plan. Return JSON only:\n{"queries":["2 to 4 search strings, each a few key terms or phrases, the most specific first"],"keywords":["main concepts and their synonyms"],"yearFrom":2010,"yearTo":${new Date().getUTCFullYear()},"include":["what a paper must have to be included, e.g. population, setting, topic, study type"],"exclude":["what rules a paper out"]}\n\nRules: queries are short (3 to 8 words) so the databases return enough results; cover the main synonyms across the queries; choose a year range that suits the topic (the last 10 to 15 years unless older work is essential); criteria are concrete and few (2 to 5 each).`,
    1500,
  );
  const plan = cleanPlan(out);
  if (!plan.queries.length) throw new FindError("A search plan couldn't be made from that question. Try rewording it.");
  await db.update(findProjects).set({ plan }).where(eq(findProjects.id, id));
  return plan;
}

/** Saves the client's plan and the number of papers wanted; `approve` starts the search. */
export async function savePlan(db: DB, ownerId: string, id: string, raw: Partial<Record<keyof FindPlan, unknown>>, target: number, approve: boolean) {
  const p = await mustOwn(db, ownerId, id);
  if (p.planApproved) throw new FindError("This search has already started.");
  const plan = cleanPlan(raw);
  if (!plan.queries.length) throw new FindError("Add at least one search.");
  const n = Math.round(Number(target));
  if (!(n >= 1 && n <= MAX_TARGET)) throw new FindError(`Choose between 1 and ${MAX_TARGET} papers.`);
  await db
    .update(findProjects)
    .set({ plan, target: n, ...(approve ? { planApproved: true, stage: "search", progress: {}, error: null } : {}) })
    .where(eq(findProjects.id, id));
}

// ───────── searching the databases ─────────

export type Found = { doi?: string; openalexId?: string; pmid?: string; pmcid?: string; title: string; authors: string[]; year?: number; venue?: string; abstract?: string; citedBy?: number; pdfUrls: string[] };

export const cleanDoi = (s: unknown) => {
  const m = String(s ?? "").match(/10\.\d{4,9}\/[^\s"<>]+/i);
  return m ? m[0].replace(/[).,;\]]+$/, "").toLowerCase() : undefined;
};
const normTitle = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
const stripTags = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

function fromInverted(idx: unknown): string | undefined {
  if (!idx || typeof idx !== "object") return undefined;
  const words: string[] = [];
  for (const [w, pos] of Object.entries(idx as Record<string, number[]>)) for (const i of pos) words[i] = w;
  const s = words.filter(Boolean).join(" ").trim();
  return s || undefined;
}

async function getJson<T>(url: string, fetcher: typeof fetch): Promise<T | null> {
  try {
    const res = await fetcher(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

type OAWork = {
  id?: string;
  doi?: string;
  display_name?: string;
  title?: string;
  publication_year?: number;
  authorships?: { author?: { display_name?: string } }[];
  primary_location?: { source?: { display_name?: string } | null; pdf_url?: string | null } | null;
  best_oa_location?: { pdf_url?: string | null; landing_page_url?: string | null } | null;
  locations?: { pdf_url?: string | null }[];
  open_access?: { oa_url?: string | null; is_oa?: boolean };
  abstract_inverted_index?: unknown;
  cited_by_count?: number;
  ids?: { pmid?: string; pmcid?: string };
  type?: string;
};

export async function searchOpenAlex(query: string, plan: FindPlan, fetcher: typeof fetch = fetch, perPage = 100, oaOnly = false): Promise<Found[]> {
  const filters = ["type:article|review|preprint|dissertation"];
  if (oaOnly) filters.push("is_oa:true");
  if (plan.yearFrom) filters.push(`from_publication_date:${plan.yearFrom}-01-01`);
  if (plan.yearTo) filters.push(`to_publication_date:${plan.yearTo}-12-31`);
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&filter=${filters.join(",")}&per-page=${perPage}&select=id,doi,display_name,publication_year,authorships,primary_location,best_oa_location,locations,open_access,abstract_inverted_index,cited_by_count,ids,type&mailto=${CONTACT}${process.env.OPENALEX_API_KEY ? `&api_key=${process.env.OPENALEX_API_KEY}` : ""}`;
  const data = await getJson<{ results?: OAWork[] }>(url, fetcher);
  return (data?.results ?? []).map(foundFromWork).filter((x): x is Found => !!x);
}

const OA_SELECT = "id,doi,display_name,publication_year,authorships,primary_location,best_oa_location,locations,open_access,abstract_inverted_index,cited_by_count,ids,type";
const oaKey = () => `&mailto=${CONTACT}${process.env.OPENALEX_API_KEY ? `&api_key=${process.env.OPENALEX_API_KEY}` : ""}`;

/**
 * Finds the record of one paper the person picked somewhere else (Google Scholar, a reference file):
 * by DOI when there is one, otherwise by title, accepting only a near-identical title (and year, when known).
 */
export async function lookupWork(ref: { doi?: string; title: string; year?: number }, fetcher: typeof fetch = fetch): Promise<Found | null> {
  const doi = cleanDoi(ref.doi);
  if (doi) {
    const w = await getJson<OAWork>(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=${OA_SELECT}${oaKey()}`, fetcher);
    const f = w ? foundFromWork(w) : null;
    if (f) return f;
  }
  const want = normTitle(ref.title);
  if (want.split(" ").length < 3) return null;
  const data = await getJson<{ results?: OAWork[] }>(`https://api.openalex.org/works?search=${encodeURIComponent(ref.title.slice(0, 300))}&per-page=5&select=${OA_SELECT}${oaKey()}`, fetcher);
  for (const w of data?.results ?? []) {
    const f = foundFromWork(w);
    if (!f) continue;
    if (ref.year && f.year && Math.abs(ref.year - f.year) > 1) continue;
    if (titleSimilarity(want, normTitle(f.title)) >= 0.88) return f;
  }
  return null;
}

/** Share of words two titles have in common (0..1). */
export function titleSimilarity(a: string, b: string) {
  const A = new Set(a.split(" ").filter(Boolean));
  const B = new Set(b.split(" ").filter(Boolean));
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return (2 * both) / (A.size + B.size);
}

function foundFromWork(w: OAWork): Found | null {
      const title = stripTags(w.display_name ?? w.title ?? "");
      if (!title) return null;
      const urls = [w.best_oa_location?.pdf_url, w.primary_location?.pdf_url, ...(w.locations ?? []).map((l) => l.pdf_url), w.open_access?.oa_url].filter((u): u is string => !!u);
      const pmcid = w.ids?.pmcid?.match(/PMC\d+/i)?.[0]?.toUpperCase();
      if (pmcid) urls.push(`https://europepmc.org/articles/${pmcid}?pdf=render`);
      return {
        doi: cleanDoi(w.doi),
        openalexId: w.id?.replace("https://openalex.org/", ""),
        pmid: w.ids?.pmid?.match(/\d+$/)?.[0],
        pmcid,
        title,
        authors: (w.authorships ?? []).map((a) => a.author?.display_name ?? "").filter(Boolean).slice(0, 30),
        year: w.publication_year,
        venue: w.primary_location?.source?.display_name ?? undefined,
        abstract: fromInverted(w.abstract_inverted_index),
        citedBy: w.cited_by_count,
        pdfUrls: [...new Set(urls)],
      };
}

type EPMC = {
  title?: string;
  authorString?: string;
  pubYear?: string;
  journalInfo?: { journal?: { title?: string } };
  abstractText?: string;
  doi?: string;
  pmid?: string;
  pmcid?: string;
  isOpenAccess?: string;
  citedByCount?: number;
  fullTextUrlList?: { fullTextUrl?: { availability?: string; documentStyle?: string; url?: string }[] };
};

export async function searchEuropePmc(query: string, plan: FindPlan, fetcher: typeof fetch = fetch, pageSize = 100): Promise<Found[]> {
  let q = `(${query})`;
  if (plan.yearFrom || plan.yearTo) q += ` AND PUB_YEAR:[${plan.yearFrom ?? 1900} TO ${plan.yearTo ?? new Date().getUTCFullYear()}]`;
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(q)}&format=json&resultType=core&pageSize=${pageSize}`;
  const data = await getJson<{ resultList?: { result?: EPMC[] } }>(url, fetcher);
  return (data?.resultList?.result ?? [])
    .map((r): Found | null => {
      const title = stripTags(r.title ?? "");
      if (!title) return null;
      const urls = (r.fullTextUrlList?.fullTextUrl ?? []).filter((u) => u.documentStyle === "pdf" && /open access|free/i.test(u.availability ?? "") && u.url).map((u) => u.url!);
      if (r.pmcid && r.isOpenAccess === "Y") urls.unshift(`https://europepmc.org/articles/${r.pmcid}?pdf=render`);
      return {
        doi: cleanDoi(r.doi),
        pmid: r.pmid,
        pmcid: r.pmcid,
        title,
        authors: (r.authorString ?? "").replace(/\.$/, "").split(/,\s*/).filter(Boolean).slice(0, 30),
        year: Number(r.pubYear) || undefined,
        venue: r.journalInfo?.journal?.title,
        abstract: r.abstractText ? stripTags(r.abstractText) : undefined,
        citedBy: r.citedByCount,
        pdfUrls: [...new Set(urls)],
      };
    })
    .filter((x): x is Found => !!x);
}

/** Merges results from both databases: one record per paper, keeping the richest details. */
export function mergeFound(lists: Found[][]): Found[] {
  const out: Found[] = [];
  const byKey = new Map<string, Found>();
  for (const list of lists)
    for (const f of list) {
      const keys = [f.doi && `doi:${f.doi}`, `t:${normTitle(f.title)}`].filter(Boolean) as string[];
      const hit = keys.map((k) => byKey.get(k)).find(Boolean);
      if (hit) {
        hit.doi ??= f.doi;
        hit.openalexId ??= f.openalexId;
        hit.pmid ??= f.pmid;
        hit.pmcid ??= f.pmcid;
        hit.abstract = (f.abstract?.length ?? 0) > (hit.abstract?.length ?? 0) ? f.abstract : hit.abstract;
        hit.citedBy = Math.max(hit.citedBy ?? 0, f.citedBy ?? 0) || undefined;
        hit.venue ??= f.venue;
        hit.year ??= f.year;
        hit.pdfUrls = [...new Set([...hit.pdfUrls, ...f.pdfUrls])];
        for (const k of keys) byKey.set(k, hit);
      } else {
        const copy = { ...f, pdfUrls: [...f.pdfUrls] };
        out.push(copy);
        for (const k of keys) byKey.set(k, copy);
      }
    }
  return out;
}

export async function unpaywallPdfs(doi: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const data = await getJson<{ best_oa_location?: { url_for_pdf?: string | null }; oa_locations?: { url_for_pdf?: string | null }[] }>(
    `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${CONTACT}`,
    fetcher,
  );
  if (!data) return [];
  return [...new Set([data.best_oa_location?.url_for_pdf, ...(data.oa_locations ?? []).map((l) => l.url_for_pdf)].filter((u): u is string => !!u))];
}

/** Only ordinary public web addresses: never this server, a private network or a non-web scheme. */
export function safeUrl(u: string) {
  try {
    const url = new URL(u);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const h = url.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h === "0.0.0.0" || h.startsWith("[")) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
      const [a, b] = h.split(".").map(Number);
      if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Semantic Scholar's open-access copy of a paper, if it knows one. */
export async function semanticScholarPdf(doi: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const data = await getJson<{ openAccessPdf?: { url?: string | null } | null }>(`https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=openAccessPdf`, fetcher);
  return data?.openAccessPdf?.url ? [data.openAccessPdf.url] : [];
}

// Publishers and repositories often refuse unknown programs, so downloads identify as an ordinary browser.
const BROWSER_HEADERS = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  accept: "application/pdf,text/html;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
};

const decodeHtml = (s: string) => s.replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&#47;/g, "/").replace(/&quot;/g, '"');

/**
 * Many free papers sit behind a landing page (journal sites, university repositories) with a
 * "Download PDF" link. This finds those links: the citation_pdf_url tag Google Scholar asks
 * publishers to add, PDF alternates, repository file links, and OJS article "view" links.
 */
export function pdfLinksIn(html: string, base: string): string[] {
  const out: string[] = [];
  const add = (href: string | undefined) => {
    if (!href) return;
    try {
      const u = new URL(decodeHtml(href.trim()), base).toString();
      if (!out.includes(u)) out.push(u);
    } catch {
      /* not a link */
    }
  };
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const name = tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (name && ["citation_pdf_url", "bepress_citation_pdf_url", "eprints.document_url", "wkhealth_pdf_url"].includes(name)) add(tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1]);
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) if (/type\s*=\s*["']application\/pdf["']/i.test(m[0])) add(m[0].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]);
  const anchors = [...html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)];
  for (const [, href, text] of anchors) {
    const h = href.toLowerCase();
    if (/\.pdf(\?|#|$)/.test(h) || /\/bitstream\/|\/bitstreams\/[^/]+\/download|\/article\/download\/|\/server\/api\/core\/bitstreams\//.test(h) || (/download/.test(h) && /pdf|full ?text|download/i.test(text))) add(href);
  }
  // OJS: /article/view/123/456 is the PDF viewer; /article/download/123/456 is the file
  for (const [, href] of anchors) {
    const v = href.match(/^(.*\/article\/)view(\/\d+\/\d+)(?:[?#].*)?$/);
    if (v && /pdf/i.test(html.slice(Math.max(0, html.indexOf(href) - 200), html.indexOf(href) + 400))) add(`${v[1]}download${v[2]}`);
  }
  return out.filter((u) => safeUrl(u)).slice(0, 6);
}

const looksPdf = (bytes: Uint8Array) => new TextDecoder().decode(bytes.slice(0, 1024)).includes("%PDF");

/**
 * Downloads the first copy that really is a PDF. A web page instead of a PDF is searched for its
 * PDF link (one level deep), so free papers on journal and repository pages are found too.
 */
export async function downloadPdf(urls: string[], fetcher: typeof fetch = fetch): Promise<Uint8Array | null> {
  const queue = urls.filter(safeUrl).map((u) => ({ u, depth: 0 }));
  const seen = new Set<string>();
  let fetches = 0;
  while (queue.length && fetches < 14) {
    const { u, depth } = queue.shift()!;
    if (seen.has(u)) continue;
    seen.add(u);
    fetches++;
    try {
      const res = await fetcher(u, { headers: BROWSER_HEADERS, redirect: "follow", signal: AbortSignal.timeout(40_000) });
      if (!res.ok) continue;
      const len = Number(res.headers.get("content-length") ?? 0);
      if (len > MAX_PDF_BYTES) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > MAX_PDF_BYTES) continue;
      if (looksPdf(bytes) && bytes.byteLength >= 1000) return bytes;
      const type = res.headers.get("content-type") ?? "";
      if (depth === 0 && (/html/i.test(type) || /<html|<!doctype html/i.test(new TextDecoder().decode(bytes.slice(0, 2000))))) {
        const links = pdfLinksIn(new TextDecoder().decode(bytes), res.url || u);
        queue.unshift(...links.map((l) => ({ u: l, depth: 1 })));
      }
    } catch {
      /* try the next copy */
    }
  }
  return null;
}

/** Every place a free copy of this paper might be, best first. */
async function copiesOf(x: Paper, fetcher: typeof fetch) {
  const urls = [...x.pdfUrls];
  if (x.pmcid) urls.push(`https://europepmc.org/articles/${x.pmcid}?pdf=render`);
  if (x.doi) {
    const [a, b] = await Promise.all([unpaywallPdfs(x.doi, fetcher), semanticScholarPdf(x.doi, fetcher)]);
    urls.push(...a, ...b, `https://doi.org/${x.doi}`); // the publisher's own page last: open-access journals link the PDF there
  }
  return [...new Set(urls)];
}

// ───────── screening and reading, with Claude ─────────

const SCREEN_SYSTEM = `You screen search results for a literature review, like a careful research assistant. You judge each paper by its title and abstract against the research question and the criteria. You never invent details.`;

function criteria(p: Project) {
  const plan = p.plan!;
  return `Research question: ${p.question}\nInclude papers that: ${plan.include.join("; ") || "(no extra criteria)"}\nExclude papers that: ${plan.exclude.join("; ") || "(none)"}${plan.yearFrom || plan.yearTo ? `\nYears: ${plan.yearFrom ?? "any"} to ${plan.yearTo ?? "now"}` : ""}`;
}

export async function screenBatch(p: Project, batch: Paper[]) {
  const items = batch.map((x, i) => ({ i, title: x.title, year: x.year ?? null, venue: x.venue ?? null, abstract: (x.abstract ?? "").slice(0, 1400) || null }));
  const out = await claudeJson<{ results?: { i?: number; score?: number; keep?: boolean; reason?: string }[] }>(
    SCREEN_SYSTEM,
    `${criteria(p)}\n\nPapers:\n${JSON.stringify(items)}\n\nFor every paper return JSON only: {"results":[{"i":0,"score":0-100,"keep":true,"reason":"one short sentence"}]}\nscore = how likely the full paper meets the criteria and helps answer the question. keep = worth downloading and reading in full. Be inclusive at this stage: the full paper is read before anything is included, so keep every paper that could plausibly help (score 40 or more), including ones that cover only part of the question or a closely related population or setting. Drop only papers that are clearly off topic. With no abstract, judge on the title.`,
    Math.min(8000, 400 + batch.length * 80),
  );
  const res = new Map((out.results ?? []).map((r) => [Number(r.i), r]));
  return batch.map((x, i) => {
    const r = res.get(i);
    const score = Math.max(0, Math.min(100, Math.round(Number(r?.score) || 0)));
    return { id: x.id, score, keep: r ? score >= 40 || (!!r.keep && score >= 30) : false, reason: str(r?.reason, 300) || "Not judged." };
  });
}

const READ_SYSTEM = `You are a careful reviewer who reads full research papers for a literature review. You judge the WHOLE paper (methods and results, not only the abstract) against the research question and criteria, and you only state what the paper says.`;

export async function readPaper(p: Project, paper: Paper, pages: string[]) {
  let text = "";
  for (let i = 0; i < pages.length && text.length < 60_000; i++) text += `\n[page ${i + 1}]\n${pages[i].slice(0, 12_000)}`;
  const out = await claudeJson<Record<string, unknown>>(
    READ_SYSTEM,
    `${criteria(p)}\n\nPaper: ${paper.title} (${paper.year ?? "n.d."})${paper.venue ? `, ${paper.venue}` : ""}\n\nFull text:${text}\n\nReturn JSON only:\n{"verdict":"include|maybe|exclude","reason":"why, in one or two sentences tied to the criteria","aim":"","design":"study design and methods","sample":"who/what and how many","setting":"country or context","findings":"the main findings, specific","relevance":"how it helps answer the research question","limitations":"","quote":"one exact sentence copied from the text that best shows its relevance","page":3}\ninclude = clearly meets the criteria and helps answer the question; maybe = partly; exclude = does not. Leave a field empty if the paper doesn't say.`,
    1800,
  );
  const verdict = ["include", "maybe", "exclude"].includes(String(out.verdict)) ? String(out.verdict) : "maybe";
  const b: FindBreakdown = { reason: str(out.reason, 600) || "No reason given." };
  for (const k of ["aim", "design", "sample", "setting", "findings", "relevance", "limitations"] as const) {
    const v = str(out[k], 900);
    if (v) b[k] = v;
  }
  // keep a quote only if it really is in the paper
  const q = str(out.quote, 600);
  const found = q ? findQuote(q, text) : null;
  if (found) {
    b.quote = found;
    const pg = Math.round(Number(out.page));
    if (pg >= 1 && pg <= pages.length && findQuote(found, pages[pg - 1])) b.page = pg;
    else {
      const at = pages.findIndex((pgText) => findQuote(found, pgText));
      if (at >= 0) b.page = at + 1;
    }
  }
  return { verdict, breakdown: b };
}

// ───────── the pipeline ─────────

export type Deps = { fetcher?: typeof fetch; screen?: typeof screenBatch; read?: typeof readPaper; broaden?: typeof broaden };

/** New, broader searches when the first ones didn't yield enough papers: synonyms, related settings, the wider topic. */
export async function broaden(p: Project, used: string[]) {
  const out = await claudeJson<{ queries?: unknown }>(
    PLAN_SYSTEM,
    `${criteria(p)}\n\nThese searches have been run already and did not find enough relevant papers:\n${used.map((q) => `- ${q}`).join("\n")}\n\nWrite 3 NEW searches that will find more relevant papers: broader terms, synonyms, related populations or settings, and the wider topic the question sits in. Each 2 to 6 words, different from the ones above. Return JSON only: {"queries":["…","…","…"]}`,
    600,
  );
  const seen = new Set(used.map((q) => q.toLowerCase().trim()));
  return strs(out.queries, 4, 200).filter((q) => !seen.has(q.toLowerCase()));
}

async function claim(db: DB, id: string) {
  const stale = new Date(Date.now() - STALE_MS);
  const [p] = await db
    .update(findProjects)
    .set({ runningAt: new Date() })
    .where(and(eq(findProjects.id, id), or(isNull(findProjects.runningAt), lt(findProjects.runningAt, stale))))
    .returning();
  return p ? asProject(p) : null;
}

const setProgress = (db: DB, id: string, patch: Partial<typeof findProjects.$inferInsert>) => db.update(findProjects).set({ ...patch, runningAt: new Date() }).where(eq(findProjects.id, id));

async function counts(db: DB, id: string): Promise<Progress> {
  const [c] = await db
    .select({
      found: sql<number>`count(*)::int`,
      screened: sql<number>`count(*) filter (where ${findPapers.screen} <> 'pending')::int`,
      kept: sql<number>`count(*) filter (where ${findPapers.screen} = 'keep')::int`,
      downloaded: sql<number>`count(*) filter (where ${findPapers.file} in ('downloaded','uploaded'))::int`,
      closed: sql<number>`count(*) filter (where ${findPapers.file} = 'closed')::int`,
      included: sql<number>`count(*) filter (where ${findPapers.verdict} = 'include')::int`,
      maybe: sql<number>`count(*) filter (where ${findPapers.verdict} = 'maybe')::int`,
      requested: sql<number>`count(*) filter (where ${findPapers.manual} = 'requested')::int`,
    })
    .from(findPapers)
    .where(eq(findPapers.projectId, id));
  return c;
}

const RUNNING = new Set<string>();

/**
 * Runs (or carries on) a project's search, screening, downloading and reading. Each stage saves as
 * it goes, so a run that stops (a restart, a timeout) is picked up where it left off.
 */
export async function runProject(db: DB, id: string, deps: Deps = {}) {
  if (RUNNING.has(id)) return;
  RUNNING.add(id);
  try {
    let p = await claim(db, id);
    if (!p || !p.planApproved || p.stage === "done" || !p.plan) return;
    let plan0: FindPlan = p.plan;
    const [owner] = await db.select({ id: users.id, roles: users.roles, name: users.name, email: users.email }).from(users).where(eq(users.id, p.ownerId));
    if (!owner) return;
    const fetcher = deps.fetcher ?? fetch;

    const insertFound = async (found: Found[]) => {
      const have = new Set((await db.select({ doi: findPapers.doi, title: findPapers.title }).from(findPapers).where(eq(findPapers.projectId, id))).map((x) => x.doi ?? `t:${normTitle(x.title)}`));
      const fresh = found.filter((f) => !have.has(f.doi ?? `t:${normTitle(f.title)}`)).slice(0, MAX_CANDIDATES);
      for (let i = 0; i < fresh.length; i += 100)
        await db.insert(findPapers).values(
          fresh.slice(i, i + 100).map((f) => ({ projectId: id, doi: f.doi, openalexId: f.openalexId, pmid: f.pmid, pmcid: f.pmcid, title: f.title.slice(0, 600), authors: f.authors, year: f.year, venue: f.venue?.slice(0, 300), abstract: f.abstract?.slice(0, 6000), citedBy: f.citedBy, pdfUrls: f.pdfUrls })),
        );
      return fresh.length;
    };
    // each search runs on both databases, plus an open-access-only pass so the folder fills with papers that can be downloaded
    const searchAll = async (queries: string[], plan: FindPlan) => {
      const lists: Found[][] = [];
      for (const q of queries) {
        const [a, b, c] = await Promise.all([searchOpenAlex(q, plan, fetcher, 100), searchOpenAlex(q, plan, fetcher, 100, true), searchEuropePmc(q, plan, fetcher)]);
        lists.push(b, a, c);
      }
      return insertFound(mergeFound(lists));
    };

    for (let step = 0; step < 12; step++) {
      if (p.stage === "search") {
        await searchAll(plan0.queries, plan0);
        const n = (await counts(db, id)).found ?? 0;
        if (!n) {
          await setProgress(db, id, { stage: "failed", error: "The databases found no papers for these searches. Edit the searches (fewer, broader words) and try again.", progress: { found: 0 } });
          return;
        }
        await setProgress(db, id, { stage: "screen", progress: await counts(db, id) });
        p = { ...p, stage: "screen" };
      }

      if (p.stage === "screen") {
        for (;;) {
          const batch = (await db.select().from(findPapers).where(and(eq(findPapers.projectId, id), eq(findPapers.screen, "pending"))).limit(40)).map(asPaper);
          if (!batch.length) break;
          const results = await metered(db, owner, "find", "find.screen", () => (deps.screen ?? screenBatch)(p!, batch));
          for (const r of results) await db.update(findPapers).set({ screen: r.keep ? "keep" : "drop", screenScore: r.score, screenReason: r.reason }).where(eq(findPapers.id, r.id));
          await setProgress(db, id, { progress: await counts(db, id) });
        }
        await setProgress(db, id, { stage: "read", progress: await counts(db, id) });
        p = { ...p, stage: "read" };
      }

      if (p.stage !== "read") break;
      const limit = p.target * 4 + 10; // papers tried, to bound time and cost
      let exhausted = false;
      for (;;) {
        const c = await counts(db, id);
        const tried = (c.downloaded ?? 0) + (c.closed ?? 0);
        if ((c.included ?? 0) >= p.target || tried >= limit) break;
        const batch = (
          await db
            .select()
            .from(findPapers)
            .where(and(eq(findPapers.projectId, id), eq(findPapers.screen, "keep"), eq(findPapers.file, "none")))
            .orderBy(desc(findPapers.screenScore), desc(findPapers.citedBy))
            .limit(Math.min(3, p.target - (c.included ?? 0)))
        ).map(asPaper);
        if (!batch.length) {
          exhausted = true;
          break;
        }
        // three at a time: downloads are slow, mostly waiting on other sites
        await Promise.all(
          batch.map(async (next) => {
            const bytes = await downloadPdf(await copiesOf(next, fetcher), fetcher);
            if (!bytes) {
              await db.update(findPapers).set({ file: "closed" }).where(eq(findPapers.id, next.id));
              return;
            }
            const key = `find/${id}/${next.id}.pdf`;
            await putAudio(db, key, bytes, "application/pdf");
            // found a free copy after all: it no longer needs retrieving by hand
            await db.update(findPapers).set({ file: "downloaded", pdfKey: key, ...(next.manual === "requested" ? { manual: null, requestedAt: null } : {}) }).where(eq(findPapers.id, next.id));
            await judge(db, owner, p!, { ...next, pdfKey: key }, bytes, deps);
          }),
        );
        await setProgress(db, id, { progress: await counts(db, id) });
      }
      // short of papers and out of candidates: search again more broadly, up to twice
      const c = await counts(db, id);
      const rounds = plan0.rounds ?? 0;
      if (exhausted && (c.included ?? 0) < p.target && rounds < MAX_ROUNDS - 1) {
        const used = [...plan0.queries, ...(plan0.more ?? [])];
        const more = await metered(db, owner, "find", "find.plan", () => (deps.broaden ?? broaden)(p!, used));
        const plan: FindPlan = { ...plan0, more: [...(plan0.more ?? []), ...more], rounds: rounds + 1 };
        plan0 = plan;
        await setProgress(db, id, { plan, progress: { ...(await counts(db, id)), note: "Searching more widely" } });
        p = { ...p, plan };
        const added = more.length ? await searchAll(more, plan) : 0;
        if (added) {
          await setProgress(db, id, { stage: "screen", progress: await counts(db, id) });
          p = { ...p, stage: "screen" };
          continue;
        }
        if (rounds + 1 < MAX_ROUNDS - 1) continue;
      }
      break;
    }

    if (p.stage === "read") {
      // relevant papers with no free copy go to the admin's retrieval queue, enough to make up the shortfall
      const c = await counts(db, id);
      const short = Math.max(0, p.target - (c.included ?? 0) - (c.requested ?? 0));
      if (short > 0) {
        const closed = await db
          .select({ id: findPapers.id })
          .from(findPapers)
          .where(and(eq(findPapers.projectId, id), eq(findPapers.screen, "keep"), eq(findPapers.file, "closed"), isNull(findPapers.manual)))
          .orderBy(desc(findPapers.screenScore), desc(findPapers.citedBy))
          .limit(short);
        if (closed.length) {
          await db.update(findPapers).set({ manual: "requested", requestedAt: new Date() }).where(inArray(findPapers.id, closed.map((x) => x.id)));
          await notifyAdmins(db, p, owner, closed.length);
        }
      }
      const done = await counts(db, id);
      await db.update(findProjects).set({ stage: "done", progress: done, runningAt: null }).where(eq(findProjects.id, id));
      await notify(db, {
        userId: owner.id,
        kind: "TOOL_ACCESS",
        title: "Your papers are ready",
        body: `${done.included ?? 0} paper${done.included === 1 ? "" : "s"} included${done.maybe ? `, ${done.maybe} possible` : ""}${done.requested ? `; ${done.requested} more are being retrieved by hand` : ""}.`,
        link: `/tools/find/${id}`,
        cta: "Open the results",
      }).catch(() => undefined);
    }
  } catch (err) {
    const paused = err instanceof QuotaError || (err instanceof Error && err.message === AI_PAUSED);
    const msg: string = err instanceof QuotaError || err instanceof FindError || err instanceof QualError ? err.message : "The search stopped unexpectedly. Click Continue to carry on.";
    if (!paused) console.error("find run", id, err);
    await db.update(findProjects).set({ error: msg, runningAt: null }).where(eq(findProjects.id, id));
  } finally {
    RUNNING.delete(id);
    await db.update(findProjects).set({ runningAt: null }).where(eq(findProjects.id, id)).catch(() => undefined);
  }
}

async function judge(db: DB, owner: { id: string; roles: string[] }, p: Project, paper: Paper, bytes: Uint8Array, deps: Deps) {
  let pages: string[];
  try {
    pages = (await readPdf(bytes)).pages;
  } catch {
    await db.update(findPapers).set({ verdict: "maybe", breakdown: { reason: "The PDF couldn't be read as text (it may be a scan). Check it yourself." } }).where(eq(findPapers.id, paper.id));
    return;
  }
  if (pages.join("").trim().length < 500) {
    await db.update(findPapers).set({ pages: pages.length, verdict: "maybe", breakdown: { reason: "The PDF has almost no readable text (it may be a scan). Check it yourself." } }).where(eq(findPapers.id, paper.id));
    return;
  }
  const r = await metered(db, owner, "find", "find.read", () => (deps.read ?? readPaper)(p, paper, pages));
  countUnit("find.paper", 1);
  await db.update(findPapers).set({ pages: pages.length, verdict: r.verdict, breakdown: r.breakdown }).where(eq(findPapers.id, paper.id));
}

async function notifyAdmins(db: DB, p: Project, owner: { name: string | null; email: string }, n: number) {
  const emails = (process.env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(emails.length ? or(sql`'ADMIN'::role = any(${users.roles})`, inArray(sql`lower(${users.email})`, emails)) : sql`'ADMIN'::role = any(${users.roles})`);
  for (const a of admins)
    await notify(db, {
      userId: a.id,
      kind: "TOOL_ACCESS",
      title: `${n} paper${n === 1 ? "" : "s"} to retrieve by hand`,
      body: `For ${owner.name ?? owner.email}: "${p.title}". No free copy could be downloaded.`,
      link: "/admin/find",
      cta: "Open the retrieval queue",
    }).catch(() => undefined);
}

/** Clears a stopped run's error so it can carry on; with a larger target, reads more papers on a finished search. */
export async function reopen(db: DB, ownerId: string, id: string, target?: number) {
  const p = await mustOwn(db, ownerId, id);
  if (!p.planApproved) throw new FindError("Approve the search plan first.");
  const patch: Partial<typeof findProjects.$inferInsert> = { error: null };
  if (target !== undefined) {
    const n = Math.round(Number(target));
    if (!(n > p.target && n <= MAX_TARGET)) throw new FindError(`Choose more than ${p.target} and at most ${MAX_TARGET}.`);
    patch.target = n;
    patch.stage = "read";
  } else if (p.stage === "failed") patch.stage = "search";
  else if (p.stage === "done") patch.stage = "read"; // keep searching for the papers still missing
  if (patch.stage === "read") {
    // give papers that couldn't be downloaded before another try, and a fresh round of wider searches
    await db.update(findPapers).set({ file: "none" }).where(and(eq(findPapers.projectId, id), eq(findPapers.file, "closed"), or(isNull(findPapers.manual), eq(findPapers.manual, "requested"))));
    if (p.plan) patch.plan = { ...p.plan, rounds: 0 };
  }
  await db.update(findProjects).set(patch).where(eq(findProjects.id, id));
}

/** The client asks for one more paper (relevant but not free) to be retrieved by hand. */
export async function requestPaper(db: DB, ownerId: string, projectId: string, paperId: string) {
  const p = await mustOwn(db, ownerId, projectId);
  const [x] = await db.select().from(findPapers).where(and(eq(findPapers.id, paperId), eq(findPapers.projectId, projectId)));
  if (!x) throw new FindError("Paper not found.");
  if (x.pdfKey) throw new FindError("You already have this paper.");
  if (x.manual === "requested") return;
  await db.update(findPapers).set({ manual: "requested", requestedAt: new Date(), manualNote: null }).where(eq(findPapers.id, paperId));
  const [owner] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, ownerId));
  await notifyAdmins(db, p, owner, 1);
}

// ───────── the admin's retrieval queue ─────────

export async function retrievalQueue(db: DB, include: "open" | "all" = "open") {
  return db
    .select({
      paperId: findPapers.id,
      projectId: findProjects.id,
      project: findProjects.title,
      question: findProjects.question,
      client: users.name,
      email: users.email,
      title: findPapers.title,
      authors: findPapers.authors,
      year: findPapers.year,
      venue: findPapers.venue,
      doi: findPapers.doi,
      manual: findPapers.manual,
      manualNote: findPapers.manualNote,
      requestedAt: findPapers.requestedAt,
      score: findPapers.screenScore,
      reason: findPapers.screenReason,
    })
    .from(findPapers)
    .innerJoin(findProjects, eq(findProjects.id, findPapers.projectId))
    .innerJoin(users, eq(users.id, findProjects.ownerId))
    .where(include === "open" ? eq(findPapers.manual, "requested") : sql`${findPapers.manual} is not null`)
    .orderBy(asc(findPapers.requestedAt))
    .limit(500);
}

/** The admin uploads the PDF for a requested paper; it is read like the others and the client is told. */
export async function fulfilPaper(db: DB, paperId: string, bytes: Uint8Array, deps: Deps = {}) {
  const [x] = await db.select().from(findPapers).where(eq(findPapers.id, paperId));
  if (!x) throw new FindError("Paper not found.");
  if (!new TextDecoder().decode(bytes.slice(0, 1024)).includes("%PDF")) throw new FindError("That file isn't a PDF.");
  if (bytes.byteLength > MAX_PDF_BYTES) throw new FindError("That PDF is larger than 30 MB.");
  const [p] = (await db.select().from(findProjects).where(eq(findProjects.id, x.projectId))).map(asProject);
  const [owner] = await db.select({ id: users.id, roles: users.roles }).from(users).where(eq(users.id, p.ownerId));
  const key = `find/${p.id}/${x.id}.pdf`;
  await putAudio(db, key, bytes, "application/pdf");
  await db.update(findPapers).set({ file: "uploaded", pdfKey: key, manual: "fulfilled" }).where(eq(findPapers.id, paperId));
  try {
    // read it as the owner would have; if the allowance is used up, it is still delivered, just not judged
    await judge(db, owner, p, asPaper({ ...x, pdfKey: key }), bytes, deps);
  } catch (err) {
    if (!(err instanceof QuotaError) && !(err instanceof QualError)) throw err;
    await db.update(findPapers).set({ verdict: "maybe", breakdown: { reason: "Added by hand. Read it yourself to decide." } }).where(eq(findPapers.id, paperId));
  }
  await db.update(findProjects).set({ progress: await counts(db, p.id) }).where(eq(findProjects.id, p.id));
  await notify(db, { userId: p.ownerId, kind: "TOOL_ACCESS", title: "A paper you needed has been added", body: x.title.slice(0, 200), link: `/tools/find/${p.id}`, cta: "Open the results" }).catch(() => undefined);
}

export async function markUnavailable(db: DB, paperId: string, note: string) {
  const [x] = await db.select().from(findPapers).where(eq(findPapers.id, paperId));
  if (!x) throw new FindError("Paper not found.");
  await db.update(findPapers).set({ manual: "unavailable", manualNote: note.trim().slice(0, 500) || null }).where(eq(findPapers.id, paperId));
  const [p] = await db.select({ id: findProjects.id, ownerId: findProjects.ownerId }).from(findProjects).where(eq(findProjects.id, x.projectId));
  await db.update(findProjects).set({ progress: await counts(db, p.id) }).where(eq(findProjects.id, p.id));
  await notify(db, { userId: p.ownerId, kind: "TOOL_ACCESS", title: "A paper couldn't be retrieved", body: `${x.title.slice(0, 160)}${note ? ` (${note.slice(0, 120)})` : ""}`, link: `/tools/find/${p.id}`, cta: "Open the results" }).catch(() => undefined);
}

// ───────── downloads ─────────

const authorYear = (x: Paper) => `${(x.authors[0] ?? "Unknown").split(/\s+/).pop()}${x.authors.length > 2 ? " et al" : x.authors.length === 2 ? ` & ${x.authors[1].split(/\s+/).pop()}` : ""} ${x.year ?? "n.d."}`;
const fileName = (x: Paper, i: number) => `${String(i + 1).padStart(2, "0")} ${authorYear(x)} - ${x.title}`.replace(/[\\/:*?"<>|\n\r\t]+/g, " ").replace(/\s+/g, " ").slice(0, 120).trim() + ".pdf";
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
};

export async function papersCsv(db: DB, ownerId: string, id: string) {
  await mustOwn(db, ownerId, id);
  const papers = (await listPapers(db, id)).filter((x) => x.verdict || x.screen === "keep");
  const cols = ["verdict", "authors", "year", "title", "journal", "doi", "pdf", "reason", "aim", "design", "sample", "setting", "findings", "relevance", "limitations", "quote", "page", "screening_score"];
  const lines = [cols.join(",")];
  for (const x of papers) {
    const b = x.breakdown ?? ({} as Partial<FindBreakdown>);
    const pdf = x.pdfKey ? "in folder" : x.manual === "requested" ? "being retrieved" : x.manual === "unavailable" ? "unavailable" : "no free copy";
    lines.push(
      [x.verdict ?? "not read", x.authors.join("; "), x.year, x.title, x.venue, x.doi ? `https://doi.org/${x.doi}` : "", pdf, b.reason ?? x.screenReason, b.aim, b.design, b.sample, b.setting, b.findings, b.relevance, b.limitations, b.quote, b.page, x.screenScore]
        .map(csvCell)
        .join(","),
    );
  }
  return new TextEncoder().encode("﻿" + lines.join("\r\n") + "\r\n");
}

export async function papersRis(db: DB, ownerId: string, id: string) {
  await mustOwn(db, ownerId, id);
  const papers = (await listPapers(db, id)).filter((x) => x.verdict === "include" || x.verdict === "maybe");
  const out: string[] = [];
  for (const x of papers) {
    out.push("TY  - JOUR", `TI  - ${x.title}`);
    for (const a of x.authors) out.push(`AU  - ${a}`);
    if (x.year) out.push(`PY  - ${x.year}`);
    if (x.venue) out.push(`JO  - ${x.venue}`);
    if (x.doi) out.push(`DO  - ${x.doi}`);
    if (x.abstract) out.push(`AB  - ${x.abstract.replace(/\s+/g, " ")}`);
    out.push("ER  - ", "");
  }
  return new TextEncoder().encode(out.join("\r\n"));
}

/** The folder: included and possible papers as PDFs, plus the spreadsheet and the references file. */
export async function folderZip(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  const papers = (await listPapers(db, id)).filter((x) => x.pdfKey && (x.verdict === "include" || x.verdict === "maybe"));
  const files: Record<string, Uint8Array> = {};
  const groups = { include: papers.filter((x) => x.verdict === "include"), maybe: papers.filter((x) => x.verdict === "maybe") };
  for (const [g, list] of Object.entries(groups))
    for (const [i, x] of list.entries()) {
      const f = await getAudio(db, x.pdfKey!);
      if (f) files[`${g === "include" ? "1 Included" : "2 Possibly relevant"}/${fileName(x, i)}`] = f.bytes;
    }
  files["papers.csv"] = await papersCsv(db, ownerId, id);
  files["references.ris"] = await papersRis(db, ownerId, id);
  files["README.txt"] = strToU8(
    `Literature Retrieval - The True Scholars\r\n\r\nResearch question: ${p.question}\r\n\r\n1 Included: papers read in full that meet your criteria.\r\n2 Possibly relevant: papers that partly meet them.\r\npapers.csv: every paper with its verdict, reason and breakdown (opens in Excel).\r\nreferences.ris: import into Zotero, Mendeley or EndNote.\r\n\r\nAll PDFs are legal open-access copies, or were added for you by our team.\r\n`,
  );
  return { bytes: zipSync(files, { level: 0 }), title: p.title };
}

export async function paperPdf(db: DB, ownerId: string, projectId: string, paperId: string) {
  await mustOwn(db, ownerId, projectId);
  const [x] = await db.select().from(findPapers).where(and(eq(findPapers.id, paperId), eq(findPapers.projectId, projectId)));
  if (!x?.pdfKey) return null;
  const f = await getAudio(db, x.pdfKey);
  return f ? { bytes: f.bytes, name: fileName(asPaper(x), 0).replace(/^01 /, "") } : null;
}

/** For the admin: one requested paper's details and the PDF once uploaded. */
export async function adminPaperPdf(db: DB, paperId: string) {
  const [x] = await db.select().from(findPapers).where(eq(findPapers.id, paperId));
  if (!x?.pdfKey) return null;
  return getAudio(db, x.pdfKey);
}

/**
 * One paper added by hand (from the Research Map): download it if a free copy exists and read it,
 * else ask the team to retrieve it.
 */
export async function fetchOne(db: DB, ownerId: string, projectId: string, paperId: string, deps: Deps = {}) {
  const p = await mustOwn(db, ownerId, projectId);
  const [row] = await db.select().from(findPapers).where(and(eq(findPapers.id, paperId), eq(findPapers.projectId, projectId)));
  if (!row) throw new FindError("Paper not found.");
  if (row.pdfKey) return "have";
  const [owner] = await db.select({ id: users.id, roles: users.roles, name: users.name, email: users.email }).from(users).where(eq(users.id, ownerId));
  const fetcher = deps.fetcher ?? fetch;
  const x = asPaper(row);
  const bytes = await downloadPdf(await copiesOf(x, fetcher), fetcher);
  if (!bytes) {
    await db.update(findPapers).set({ file: "closed", manual: "requested", requestedAt: new Date() }).where(eq(findPapers.id, paperId));
    await notifyAdmins(db, p, owner, 1);
    await db.update(findProjects).set({ progress: await counts(db, projectId) }).where(eq(findProjects.id, projectId));
    return "requested";
  }
  const key = `find/${projectId}/${paperId}.pdf`;
  await putAudio(db, key, bytes, "application/pdf");
  await db.update(findPapers).set({ file: "downloaded", pdfKey: key }).where(eq(findPapers.id, paperId));
  if (p.plan) await judge(db, owner, p, { ...x, pdfKey: key }, bytes, deps);
  await db.update(findProjects).set({ progress: await counts(db, projectId) }).where(eq(findProjects.id, projectId));
  return "downloaded";
}
