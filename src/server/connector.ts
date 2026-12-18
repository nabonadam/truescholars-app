/**
 * The True Scholars Connector: papers a person picks themselves (on Google Scholar, on a journal's
 * page, or from a reference file they exported) go into one of their Literature Retrieval searches.
 *
 * The person does the searching in their own browser; the extension only sends what they choose.
 * Each paper is matched to its scholarly record (OpenAlex), then its legal free copy is downloaded
 * and read like any other paper in the search. Nothing here searches Google.
 */

import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { connectorTokens, findPapers, findProjects, users } from "@/db/schema";
import { FindError, cleanDoi, createProject, lookupWork, titleSimilarity, type Found } from "./find";
import { canUse, toolAccessFor } from "./toolAccess";

export class ConnectorError extends Error {}

const MAX_ITEMS = 50;
const MAX_FILE_ITEMS = 300;

// ───────── connecting a browser ─────────

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** A new token for one browser. Shown once, to the extension; only its hash is kept. */
export async function createConnectorToken(db: DB, userId: string, label: string) {
  const token = `tsc_${randomBytes(32).toString("base64url")}`;
  await db.insert(connectorTokens).values({ userId, tokenHash: hash(token), label: label.slice(0, 80) || "Browser" });
  return token;
}

/** The account a token belongs to, or null. */
export async function userForToken(db: DB, header: string | null) {
  const token = header?.match(/^Bearer\s+(tsc_[A-Za-z0-9_-]{20,})$/)?.[1];
  if (!token) return null;
  const [row] = await db
    .select({ id: users.id, roles: users.roles, name: users.name, email: users.email, tokenId: connectorTokens.id })
    .from(connectorTokens)
    .innerJoin(users, eq(users.id, connectorTokens.userId))
    .where(eq(connectorTokens.tokenHash, hash(token)));
  if (!row) return null;
  await db.update(connectorTokens).set({ lastUsedAt: new Date() }).where(eq(connectorTokens.id, row.tokenId));
  return row;
}

export async function listConnections(db: DB, userId: string) {
  return db.select({ id: connectorTokens.id, label: connectorTokens.label, createdAt: connectorTokens.createdAt, lastUsedAt: connectorTokens.lastUsedAt }).from(connectorTokens).where(eq(connectorTokens.userId, userId)).orderBy(desc(connectorTokens.createdAt));
}

export async function revokeConnection(db: DB, userId: string, id: string) {
  await db.delete(connectorTokens).where(and(eq(connectorTokens.id, id), eq(connectorTokens.userId, userId)));
}

// ───────── what the person picked ─────────

/** One paper as the extension (or a reference file) describes it. */
export type Picked = { title: string; url?: string; pdfUrl?: string; doi?: string; authors?: string[]; byline?: string; year?: number; venue?: string; snippet?: string; citedBy?: number };

const s = (v: unknown, n = 500) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const httpUrl = (v: unknown) => {
  const u = s(v, 2000);
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : undefined;
  } catch {
    return undefined;
  }
};

export function cleanPicked(raw: unknown, max = MAX_ITEMS): Picked[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, max).flatMap((r): Picked[] => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    const title = s(o.title, 600).replace(/^\[(?:pdf|html|book|citation|b|c)\]\s*/i, "");
    if (title.length < 5) return [];
    const url = httpUrl(o.url);
    const byline = s(o.byline, 400) || undefined;
    const y = Number(o.year) || Number(byline?.match(/\b(19[5-9]\d|20[0-4]\d)\b/)?.[1]);
    return [
      {
        title,
        url,
        pdfUrl: httpUrl(o.pdfUrl),
        doi: cleanDoi(s(o.doi, 300) || url),
        authors: Array.isArray(o.authors) ? o.authors.map((a) => s(a, 120)).filter(Boolean).slice(0, 30) : undefined,
        byline,
        year: y >= 1900 && y <= new Date().getUTCFullYear() + 1 ? y : undefined,
        venue: s(o.venue, 300) || undefined,
        snippet: s(o.snippet, 1500) || undefined,
        citedBy: Number.isFinite(Number(o.citedBy)) ? Math.max(0, Math.round(Number(o.citedBy))) : undefined,
      },
    ];
  });
}

/**
 * A PDF link found next to a result is used only when it isn't a shadow library or a
 * site of user uploads whose rights are unclear: the tool downloads legal copies only.
 */
export function pdfAllowed(url: string | undefined) {
  if (!url) return false;
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    host = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  return !/(^|\.)(sci-hub|scihub|libgen|library\.lol|z-lib|zlibrary|1lib|annas-archive|booksc|researchgate\.net|academia\.edu|scribd\.com|dokumen\.pub|pdfcoffee|vdoc\.pub|studocu)/.test(host);
}

// ───────── into a search ─────────

/** The searches a person can send papers to, newest first. */
export async function searchesFor(db: DB, userId: string) {
  return db.select({ id: findProjects.id, title: findProjects.title, stage: findProjects.stage }).from(findProjects).where(eq(findProjects.ownerId, userId)).orderBy(desc(findProjects.updatedAt)).limit(50);
}

export type AddResult = { projectId: string; added: string[]; already: number; unmatched: number };

/**
 * Adds the picked papers to a search (or a new one made from the person's question). Each is matched
 * to its record for full details and free copies; a paper with no record is still added from what the
 * person picked. Downloading and reading happen afterwards, one paper at a time (see fetchOne).
 */
export async function addPicked(
  db: DB,
  user: { id: string; roles: string[] },
  to: { projectId?: string; question?: string },
  picked: Picked[],
  how: "scholar" | "page" | "file",
  deps: { lookup?: typeof lookupWork } = {},
): Promise<AddResult> {
  if (!picked.length) throw new ConnectorError("Choose at least one paper.");
  if (!canUse(await toolAccessFor(db, "find", user))) throw new ConnectorError("Your Literature Retrieval trial has ended. Upgrade to keep adding papers.");
  let projectId = to.projectId;
  if (projectId) {
    const [p] = await db.select({ id: findProjects.id }).from(findProjects).where(and(eq(findProjects.id, projectId), eq(findProjects.ownerId, user.id)));
    if (!p) throw new ConnectorError("That search doesn't exist.");
  } else {
    try {
      projectId = await createProject(db, user.id, s(to.question, 1500), 20);
    } catch (err) {
      if (err instanceof FindError) throw new ConnectorError(err.message);
      throw err;
    }
  }
  const lookup = deps.lookup ?? lookupWork;
  const existing = await db.select({ id: findPapers.id, doi: findPapers.doi, title: findPapers.title, openalexId: findPapers.openalexId }).from(findPapers).where(eq(findPapers.projectId, projectId));
  const norm = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
  const seen = (f: { doi?: string; title: string; openalexId?: string }) =>
    existing.some((e) => (f.doi && e.doi === f.doi) || (f.openalexId && e.openalexId === f.openalexId) || titleSimilarity(norm(e.title), norm(f.title)) >= 0.95);
  const reason = { scholar: "You added this from Google Scholar.", page: "You added this from the journal's page.", file: "You added this from your reference file." }[how];

  const added: string[] = [];
  let already = 0;
  let unmatched = 0;
  for (const p of picked) {
    const rec = await lookup({ doi: p.doi, title: p.title, year: p.year }).catch(() => null);
    if (!rec) unmatched++;
    const f: Found = rec ?? { title: p.title, doi: p.doi, authors: p.authors ?? authorsFromByline(p.byline), year: p.year, venue: p.venue, abstract: p.snippet, citedBy: p.citedBy, pdfUrls: [] };
    if (seen(f)) {
      already++;
      continue;
    }
    // the record's own free copies first, then the one next to the result, then the article's page
    const urls = [...f.pdfUrls, ...(pdfAllowed(p.pdfUrl) ? [p.pdfUrl!] : []), ...(p.url && pdfAllowed(p.url) ? [p.url] : [])];
    const [row] = await db
      .insert(findPapers)
      .values({
        projectId,
        doi: f.doi,
        openalexId: f.openalexId,
        pmid: f.pmid,
        pmcid: f.pmcid,
        title: f.title.slice(0, 1000),
        authors: f.authors,
        year: f.year,
        venue: f.venue,
        abstract: f.abstract,
        citedBy: f.citedBy ?? p.citedBy,
        pdfUrls: [...new Set(urls)].slice(0, 8),
        screen: "keep",
        screenScore: 100,
        screenReason: reason,
      })
      .returning({ id: findPapers.id });
    added.push(row.id);
    existing.push({ id: row.id, doi: f.doi ?? null, title: f.title, openalexId: f.openalexId ?? null });
  }
  await db.update(findProjects).set({ updatedAt: new Date() }).where(eq(findProjects.id, projectId));
  return { projectId, added, already, unmatched };
}

/** "A Mensah, K Owusu - Journal of Rural Studies, 2021 - Elsevier" → ["A Mensah", "K Owusu"]. */
export function authorsFromByline(byline?: string) {
  if (!byline) return [];
  const who = byline.split(/\s+[-–]\s+/)[0] ?? "";
  return who
    .split(/,\s*/)
    .map((a) => a.replace(/…|\.\.\./g, "").trim())
    .filter((a) => a && !/^\d{4}$/.test(a))
    .slice(0, 30);
}

// ───────── reference files (Google Scholar, Zotero, Mendeley exports) ─────────

/** Papers from a RIS or BibTeX file. */
export function parseReferences(text: string): Picked[] {
  const t = text.replace(/\r/g, "");
  return /^\s*@\w+\s*\{/m.test(t) ? parseBibtex(t) : parseRis(t);
}

function parseRis(t: string): Picked[] {
  const out: Record<string, unknown>[] = [];
  let cur: Record<string, unknown> | null = null;
  for (const line of t.split("\n")) {
    const m = line.match(/^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/);
    if (!m) continue;
    const [, tag, val] = m;
    if (tag === "TY") cur = { authors: [] as string[] };
    else if (tag === "ER") {
      if (cur) out.push(cur);
      cur = null;
    } else if (cur) {
      if (tag === "TI" || tag === "T1") cur.title = cur.title ? cur.title : val;
      else if (tag === "AU" || tag === "A1") (cur.authors as string[]).push(val);
      else if (tag === "PY" || tag === "Y1" || tag === "DA") cur.year = cur.year ?? Number(val.match(/\d{4}/)?.[0]);
      else if (tag === "DO") cur.doi = val;
      else if (tag === "UR") cur.url = cur.url ?? val;
      else if (tag === "L1") cur.pdfUrl = val;
      else if (tag === "JO" || tag === "JF" || tag === "T2") cur.venue = cur.venue ?? val;
      else if (tag === "AB") cur.snippet = val;
    }
  }
  return cleanPicked(out, MAX_FILE_ITEMS);
}

function parseBibtex(t: string): Picked[] {
  const out: Record<string, unknown>[] = [];
  for (const entry of t.split(/\n\s*@/).map((e, i) => (i ? "@" + e : e))) {
    if (!/^\s*@\w+\s*\{/.test(entry) || /^\s*@(comment|string|preamble)/i.test(entry)) continue;
    const field = (name: string) => {
      const m = entry.match(new RegExp(`\\b${name}\\s*=\\s*(\\{((?:[^{}]|\\{[^{}]*\\})*)\\}|"([^"]*)"|(\\d+))`, "i"));
      const v = m ? (m[2] ?? m[3] ?? m[4] ?? "") : "";
      return v.replace(/[{}]/g, "").replace(/\\&/g, "&").replace(/\s+/g, " ").trim();
    };
    out.push({
      title: field("title"),
      authors: field("author")
        .split(/\s+and\s+/i)
        .map((a) => (a.includes(",") ? a.split(",").reverse().join(" ").trim() : a))
        .filter(Boolean),
      year: Number(field("year")) || undefined,
      doi: field("doi"),
      url: field("url"),
      venue: field("journal") || field("booktitle"),
      snippet: field("abstract"),
    });
  }
  return cleanPicked(out, MAX_FILE_ITEMS);
}

export const LIMITS = { items: MAX_ITEMS, fileItems: MAX_FILE_ITEMS };

/** For a project page: has this person connected a browser yet? */
export async function hasConnector(db: DB, userId: string) {
  const [x] = await db.select({ id: connectorTokens.id }).from(connectorTokens).where(eq(connectorTokens.userId, userId)).limit(1);
  return !!x;
}

