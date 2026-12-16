/**
 * Research Map: the literature around some papers, as a map.
 *
 * 1. Seeds: papers the person names (DOIs or titles), or the papers of a Literature Retrieval search.
 * 2. Pool: every paper the seeds cite, every paper citing them (most cited first) and OpenAlex's
 *    related works; the papers that come up most often are kept and their references fetched.
 * 3. Similarity, three ways: shared references (bibliographic coupling), being cited together
 *    (co-citation) and citing each other directly. Related papers that never cite each other still
 *    end up side by side.
 * 4. Themes: clusters found from the similarity links, named and summarised by Claude.
 * 5. Beyond the map: foundations (works most of the map cites, outside it), the frontier (recent
 *    papers that cite several map papers), bridges between themes, gaps and a reading order.
 */

import { and, desc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import type { DB } from "@/db";
import { findPapers, findProjects, researchMaps, users } from "@/db/schema";
import { QualError } from "./qual";
import { claudeJson } from "./qualAnalysis";
import { QuotaError, metered } from "./usage";

export class MapError extends Error {}

const CONTACT = "hello@thetruescholars.com";
const STALE_MS = 10 * 60_000;
export const MIN_SIZE = 20;
export const MAX_SIZE = 100;
const MAX_SEEDS = 30;
const POOL = 320;

export type Work = { id: string; doi?: string; title: string; authors: string[]; year?: number; venue?: string; citedBy: number; abstract?: string; oaUrl?: string; type?: string; refs: string[]; related: string[] };
export type Status = "include" | "maybe" | "folder" | "requested" | "candidate";
export type MapNode = Omit<Work, "refs" | "related"> & { seed: boolean; cluster: number; score: number; status?: Status; paperId?: string; bridge?: boolean; refCount?: number };
export type MapEdge = { s: string; t: string; w: number; cites?: boolean };
export type MapCluster = { id: number; name: string; summary: string; size: number; from?: number; to?: number };
export type MapGraph = { nodes: MapNode[]; edges: MapEdge[]; clusters: MapCluster[]; foundations: MapNode[]; frontier: MapNode[]; poolSize: number; builtAt: string; question?: string };
export type MapInsights = { overview: string; bridges: string; emerging: string; gaps: { title: string; why: string }[]; readingOrder: { id: string; why: string }[] };
export type ResearchMap = typeof researchMaps.$inferSelect & { graph: MapGraph | null; insights: MapInsights | null; seeds: string[] };
const asMap = (m: typeof researchMaps.$inferSelect) => m as ResearchMap;

// ───────── OpenAlex ─────────

const short = (id: string) => id.replace(/^https?:\/\/openalex\.org\//i, "").toUpperCase();
const SELECT = "id,doi,display_name,publication_year,cited_by_count,authorships,primary_location,referenced_works,related_works,abstract_inverted_index,open_access,best_oa_location,type";

type OA = {
  id?: string;
  doi?: string | null;
  display_name?: string;
  publication_year?: number;
  cited_by_count?: number;
  authorships?: { author?: { display_name?: string } }[];
  primary_location?: { source?: { display_name?: string } | null } | null;
  referenced_works?: string[];
  related_works?: string[];
  abstract_inverted_index?: Record<string, number[]> | null;
  open_access?: { oa_url?: string | null } | null;
  best_oa_location?: { pdf_url?: string | null; landing_page_url?: string | null } | null;
  type?: string;
};

function abstractOf(idx: OA["abstract_inverted_index"]) {
  if (!idx) return undefined;
  const words: string[] = [];
  for (const [w, pos] of Object.entries(idx)) for (const i of pos) words[i] = w;
  const s = words.filter(Boolean).join(" ").trim();
  return s ? s.slice(0, 1600) : undefined;
}

export function toWork(w: OA): Work | null {
  const title = (w.display_name ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  if (!w.id || !title) return null;
  return {
    id: short(w.id),
    doi: w.doi?.replace(/^https?:\/\/doi\.org\//i, "").toLowerCase() || undefined,
    title: title.slice(0, 400),
    authors: (w.authorships ?? []).map((a) => a.author?.display_name ?? "").filter(Boolean).slice(0, 12),
    year: w.publication_year,
    venue: w.primary_location?.source?.display_name ?? undefined,
    citedBy: w.cited_by_count ?? 0,
    abstract: abstractOf(w.abstract_inverted_index),
    oaUrl: w.best_oa_location?.pdf_url ?? w.open_access?.oa_url ?? undefined,
    type: w.type,
    refs: (w.referenced_works ?? []).map(short),
    related: (w.related_works ?? []).map(short),
  };
}

export type Fetcher = typeof fetch;

async function oa<T>(path: string, params: Record<string, string>, fetcher: Fetcher): Promise<T | null> {
  const q = new URLSearchParams({ ...params, mailto: CONTACT });
  if (process.env.OPENALEX_API_KEY) q.set("api_key", process.env.OPENALEX_API_KEY);
  const url = `https://api.openalex.org/${path}?${q.toString()}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetcher(url, { headers: { accept: "application/json", "user-agent": `TheTrueScholars/1.0 (mailto:${CONTACT})` }, signal: AbortSignal.timeout(30_000) });
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return null;
}

/** Many works by OpenAlex id, 50 to a request. */
export async function fetchWorks(ids: string[], fetcher: Fetcher): Promise<Work[]> {
  const out: Work[] = [];
  const unique = [...new Set(ids.map(short))];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += 50) batches.push(unique.slice(i, i + 50));
  // a few at a time, to stay polite to the API
  for (let i = 0; i < batches.length; i += 3) {
    const res = await Promise.all(batches.slice(i, i + 3).map((b) => oa<{ results?: OA[] }>("works", { filter: `openalex:${b.join("|")}`, "per-page": "50", select: SELECT }, fetcher)));
    for (const r of res) for (const w of r?.results ?? []) {
      const x = toWork(w);
      if (x) out.push(x);
    }
  }
  return out;
}

/** Works citing any of these papers. */
async function citing(ids: string[], fetcher: Fetcher, sort: "cited_by_count:desc" | "publication_date:desc", perPage: number) {
  const out: Work[] = [];
  for (let i = 0; i < ids.length; i += 40) {
    const r = await oa<{ results?: OA[] }>("works", { filter: `cites:${ids.slice(i, i + 40).join("|")}`, sort, "per-page": String(perPage), select: SELECT }, fetcher);
    for (const w of r?.results ?? []) {
      const x = toWork(w);
      if (x) out.push(x);
    }
  }
  return out;
}

const DOI = /10\.\d{4,9}\/[^\s"<>]+/i;

/** Finds each line (a DOI, an OpenAlex id, a link or a title) in OpenAlex. */
export async function resolveSeeds(lines: string[], fetcher: Fetcher): Promise<{ found: Work[]; missed: string[] }> {
  const found: Work[] = [];
  const missed: string[] = [];
  for (const raw of lines.slice(0, MAX_SEEDS)) {
    const line = raw.trim();
    if (!line) continue;
    const doi = line.match(DOI)?.[0]?.replace(/[).,;]+$/, "");
    const wid = line.match(/\bW\d{4,}\b/i)?.[0];
    let w: OA | null = null;
    if (doi) w = await oa<OA>(`works/doi:${encodeURIComponent(doi.toLowerCase())}`, { select: SELECT }, fetcher);
    else if (wid) w = await oa<OA>(`works/${wid.toUpperCase()}`, { select: SELECT }, fetcher);
    else {
      const r = await oa<{ results?: OA[] }>("works", { search: line.slice(0, 300), "per-page": "1", select: SELECT }, fetcher);
      w = r?.results?.[0] ?? null;
    }
    const x = w ? toWork(w) : null;
    if (x && !found.some((f) => f.id === x.id)) found.push(x);
    else if (!x) missed.push(line);
  }
  return { found, missed };
}

// ───────── similarity and themes ─────────

const jac = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / Math.sqrt(a.size * b.size);
};

/** How alike two papers are: shared references, cited together, citing each other. 0 to about 1. */
export function similarity(a: Work, b: Work, refs: Map<string, Set<string>>, citers: Map<string, Set<string>>) {
  const coupling = jac(refs.get(a.id) ?? new Set(), refs.get(b.id) ?? new Set());
  const cocite = jac(citers.get(a.id) ?? new Set(), citers.get(b.id) ?? new Set());
  const direct = refs.get(a.id)?.has(b.id) || refs.get(b.id)?.has(a.id) ? 0.25 : 0;
  const related = a.related.includes(b.id) || b.related.includes(a.id) ? 0.1 : 0;
  return Math.min(1, 0.55 * coupling + 0.45 * cocite + direct + related);
}

/** Groups papers by their links (weighted label propagation); small groups join their nearest. */
export function clusters(ids: string[], edges: MapEdge[], max = 8): Map<string, number> {
  const nb = new Map<string, { id: string; w: number }[]>();
  for (const id of ids) nb.set(id, []);
  for (const e of edges) {
    nb.get(e.s)?.push({ id: e.t, w: e.w });
    nb.get(e.t)?.push({ id: e.s, w: e.w });
  }
  const label = new Map(ids.map((id, i) => [id, i]));
  const order = [...ids].sort();
  for (let it = 0; it < 30; it++) {
    let changed = false;
    for (const id of order) {
      const score = new Map<number, number>();
      for (const { id: o, w } of nb.get(id) ?? []) score.set(label.get(o)!, (score.get(label.get(o)!) ?? 0) + w);
      if (!score.size) continue;
      const best = [...score.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
      if (best !== label.get(id)) {
        label.set(id, best);
        changed = true;
      }
    }
    if (!changed) break;
  }
  // merge tiny groups (and anything beyond `max`) into the group they link to most
  const sizes = () => {
    const s = new Map<number, number>();
    for (const l of label.values()) s.set(l, (s.get(l) ?? 0) + 1);
    return s;
  };
  for (let guard = 0; guard < 200; guard++) {
    const s = sizes();
    const sorted = [...s.entries()].sort((a, b) => b[1] - a[1]);
    const small = sorted.find(([, n], i) => n < 3 || i >= max);
    if (!small || sorted.length <= 1) break;
    const [l] = small;
    const pull = new Map<number, number>();
    for (const [id, lab] of label) {
      if (lab !== l) continue;
      for (const { id: o, w } of nb.get(id) ?? []) if (label.get(o) !== l) pull.set(label.get(o)!, (pull.get(label.get(o)!) ?? 0) + w);
    }
    const target = [...pull.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? sorted.find(([x]) => x !== l)![0];
    for (const [id, lab] of label) if (lab === l) label.set(id, target);
  }
  // number the groups by size, biggest first
  const rank = [...sizes().entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l);
  return new Map([...label].map(([id, l]) => [id, rank.indexOf(l)]));
}

// ───────── building a map ─────────

export type Deps = { fetcher?: Fetcher; describe?: typeof describeMap };

const RUNNING = new Set<string>();

async function claim(db: DB, id: string) {
  const stale = new Date(Date.now() - STALE_MS);
  const [m] = await db
    .update(researchMaps)
    .set({ runningAt: new Date() })
    .where(and(eq(researchMaps.id, id), or(isNull(researchMaps.runningAt), lt(researchMaps.runningAt, stale))))
    .returning();
  return m ? asMap(m) : null;
}

const stage = (db: DB, id: string, s: string) => db.update(researchMaps).set({ stage: s, runningAt: new Date() }).where(eq(researchMaps.id, id));

/** The papers of a Literature Retrieval search, with how far each got. */
async function projectPapers(db: DB, projectId: string) {
  return db
    .select({ id: findPapers.id, openalexId: findPapers.openalexId, doi: findPapers.doi, verdict: findPapers.verdict, pdfKey: findPapers.pdfKey, manual: findPapers.manual, screen: findPapers.screen, file: findPapers.file })
    .from(findPapers)
    .where(eq(findPapers.projectId, projectId));
}

const statusOf = (p: Awaited<ReturnType<typeof projectPapers>>[number]): Status =>
  p.verdict === "include" ? "include" : p.verdict === "maybe" ? "maybe" : p.pdfKey ? "folder" : p.manual === "requested" ? "requested" : "candidate";

export async function buildMap(db: DB, id: string, deps: Deps = {}) {
  if (RUNNING.has(id)) return;
  RUNNING.add(id);
  const fetcher = deps.fetcher ?? fetch;
  try {
    const m = await claim(db, id);
    if (!m || m.status !== "building") return;
    const [owner] = await db.select({ id: users.id, roles: users.roles }).from(users).where(eq(users.id, m.ownerId));
    if (!owner) return;

    // 1. seeds
    await stage(db, id, "Finding your papers");
    let seeds: Work[] = [];
    let question: string | undefined;
    const project = m.projectId ? await projectPapers(db, m.projectId) : [];
    if (m.projectId) {
      const [p] = await db.select({ question: findProjects.question }).from(findProjects).where(eq(findProjects.id, m.projectId));
      question = p?.question;
      const chosen = project
        .filter((p) => p.verdict === "include" || p.verdict === "maybe" || p.pdfKey || p.manual)
        .concat(project.filter((p) => p.screen === "keep" && !p.verdict && !p.pdfKey && !p.manual))
        .slice(0, MAX_SEEDS);
      const ids = chosen.map((p) => p.openalexId).filter((x): x is string => !!x);
      seeds = await fetchWorks(ids, fetcher);
      const dois = chosen.filter((p) => !p.openalexId && p.doi).map((p) => p.doi!);
      if (dois.length) seeds.push(...(await resolveSeeds(dois, fetcher)).found.filter((w) => !seeds.some((s) => s.id === w.id)));
    } else {
      const r = await resolveSeeds((m.query ?? "").split("\n"), fetcher);
      seeds = r.found;
    }
    if (!seeds.length) throw new MapError("None of those papers could be found in OpenAlex. Try a DOI, or the paper's exact title.");
    await db.update(researchMaps).set({ seeds: seeds.map((s) => s.id) }).where(eq(researchMaps.id, id));
    const seedIds = new Set(seeds.map((s) => s.id));

    // 2. the pool: references, citing works and related works of the seeds, by how often they come up
    await stage(db, id, "Following references and citations");
    const count = new Map<string, number>();
    const bump = (x: string, w: number) => !seedIds.has(x) && count.set(x, (count.get(x) ?? 0) + w);
    for (const s of seeds) {
      for (const r of s.refs) bump(r, 1);
      for (const r of s.related) bump(r, 1.5);
    }
    const cites = await citing([...seedIds], fetcher, "cited_by_count:desc", 100);
    const seedCiters = new Map<string, Set<string>>();
    for (const c of cites) {
      for (const r of c.refs) if (seedIds.has(r)) {
        if (!seedCiters.has(r)) seedCiters.set(r, new Set());
        seedCiters.get(r)!.add(c.id);
      }
      bump(c.id, c.refs.filter((r) => seedIds.has(r)).length);
    }
    const candIds = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, POOL).map(([x]) => x);
    const known = new Map<string, Work>([...seeds, ...cites].map((w) => [w.id, w]));
    await stage(db, id, `Reading ${candIds.length} related papers`);
    for (const w of await fetchWorks(candIds.filter((x) => !known.has(x)), fetcher)) known.set(w.id, w);
    const pool = [...seeds, ...candIds.map((x) => known.get(x)).filter((w): w is Work => !!w && !seedIds.has(w.id))];

    // 3. similarity
    await stage(db, id, "Measuring how the papers relate");
    const refs = new Map(pool.map((w) => [w.id, new Set(w.refs)]));
    const citers = new Map<string, Set<string>>();
    const poolIds = new Set(pool.map((w) => w.id));
    for (const w of [...pool, ...cites]) for (const r of w.refs) if (poolIds.has(r)) {
      if (!citers.has(r)) citers.set(r, new Set());
      citers.get(r)!.add(w.id);
    }
    for (const [s, set] of seedCiters) for (const c of set) citers.get(s)?.add(c);
    const scored = pool
      .filter((w) => !seedIds.has(w.id))
      .map((w) => {
        let sim = 0;
        for (const s of seeds) sim += similarity(w, s, refs, citers);
        return { w, score: sim / seeds.length + Math.log10(1 + w.citedBy) * 0.01 + Math.min(1, (count.get(w.id) ?? 0) / seeds.length) * 0.05 };
      })
      .sort((a, b) => b.score - a.score);
    const take = Math.max(0, m.size - seeds.length);
    const chosen = [...seeds.map((w) => ({ w, score: 1 })), ...scored.slice(0, take)];
    const ids = chosen.map((c) => c.w.id);

    // links: each paper to its closest neighbours
    const edges: MapEdge[] = [];
    const seen = new Set<string>();
    for (const a of chosen) {
      const near = chosen
        .filter((b) => b.w.id !== a.w.id)
        .map((b) => ({ b, s: similarity(a.w, b.w, refs, citers) }))
        .filter((x) => x.s >= 0.04)
        .sort((x, y) => y.s - x.s)
        .slice(0, 5);
      for (const { b, s } of near) {
        const key = [a.w.id, b.w.id].sort().join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ s: a.w.id, t: b.w.id, w: Math.round(s * 1000) / 1000, cites: refs.get(a.w.id)?.has(b.w.id) || refs.get(b.w.id)?.has(a.w.id) || undefined });
      }
    }

    // 4. themes and bridges
    const groups = clusters(ids, edges);
    const crossWeight = new Map<string, number>();
    const touches = new Map<string, Set<number>>();
    for (const e of edges) {
      const [ga, gb] = [groups.get(e.s)!, groups.get(e.t)!];
      for (const [x, g] of [[e.s, gb], [e.t, ga]] as const) {
        if (!touches.has(x)) touches.set(x, new Set());
        touches.get(x)!.add(g);
      }
      if (ga !== gb) {
        crossWeight.set(e.s, (crossWeight.get(e.s) ?? 0) + e.w);
        crossWeight.set(e.t, (crossWeight.get(e.t) ?? 0) + e.w);
      }
    }
    const bridges = new Set(
      [...crossWeight.entries()]
        .filter(([x]) => (touches.get(x)?.size ?? 0) >= 2)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([x]) => x),
    );

    // 5. foundations (cited by much of the map, outside it) and the frontier (recent papers citing several)
    await stage(db, id, "Finding the foundations and the newest work");
    const idSet = new Set(ids);
    const refCount = new Map<string, number>();
    for (const c of chosen) for (const r of c.w.refs) if (!idSet.has(r)) refCount.set(r, (refCount.get(r) ?? 0) + 1);
    const minRefs = Math.max(2, Math.round(chosen.length * 0.08));
    const foundIds = [...refCount.entries()].filter(([, n]) => n >= minRefs).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([x]) => x);
    const foundations = (await fetchWorks(foundIds, fetcher)).map((w) => ({ ...strip(w), seed: false, cluster: -1, score: 0, refCount: refCount.get(w.id) })).sort((a, b) => (b.refCount ?? 0) - (a.refCount ?? 0));
    const recent = await citing(ids, fetcher, "publication_date:desc", 200);
    const frontier = recent
      .filter((w) => !idSet.has(w.id))
      .map((w) => ({ w, n: w.refs.filter((r) => idSet.has(r)).length }))
      .filter((x) => x.n >= 2)
      .sort((a, b) => b.n - a.n || (b.w.year ?? 0) - (a.w.year ?? 0))
      .slice(0, 12)
      .map(({ w, n }) => ({ ...strip(w), seed: false, cluster: -1, score: 0, refCount: n }));

    // the person's own papers, marked
    const byOa = new Map(project.filter((p) => p.openalexId).map((p) => [short(p.openalexId!), p]));
    const byDoi = new Map(project.filter((p) => p.doi).map((p) => [p.doi!, p]));
    const nodes: MapNode[] = chosen.map(({ w, score }) => {
      const p = byOa.get(w.id) ?? (w.doi ? byDoi.get(w.doi) : undefined);
      return { ...strip(w), seed: seedIds.has(w.id), cluster: groups.get(w.id) ?? 0, score: Math.round(score * 1000) / 1000, bridge: bridges.has(w.id) || undefined, ...(p ? { status: statusOf(p), paperId: p.id } : {}) };
    });
    const groupIds = [...new Set(nodes.map((n) => n.cluster))].sort((a, b) => a - b);
    const graph: MapGraph = {
      nodes,
      edges,
      clusters: groupIds.map((g) => {
        const yrs = nodes.filter((n) => n.cluster === g && n.year).map((n) => n.year!);
        return { id: g, name: `Theme ${g + 1}`, summary: "", size: nodes.filter((n) => n.cluster === g).length, from: yrs.length ? Math.min(...yrs) : undefined, to: yrs.length ? Math.max(...yrs) : undefined };
      }),
      foundations,
      frontier,
      poolSize: pool.length,
      builtAt: new Date().toISOString(),
      question,
    };
    await db.update(researchMaps).set({ graph, stage: "Naming the themes" }).where(eq(researchMaps.id, id));

    // 6. themes named and insights written (the map is usable even if this part fails)
    let insights: MapInsights | null = null;
    try {
      const d = await metered(db, owner, "find", "map.describe", () => (deps.describe ?? describeMap)(graph));
      for (const c of graph.clusters) {
        const named = d.themes.find((t) => t.id === c.id);
        if (named) Object.assign(c, { name: named.name, summary: named.summary });
      }
      insights = d.insights;
    } catch (err) {
      if (!(err instanceof QuotaError || err instanceof QualError)) console.error("map describe", id, err);
    }
    const title = m.projectId || m.title !== "New map" ? m.title : seeds[0].title.slice(0, 160);
    await db.update(researchMaps).set({ graph, insights, title, status: "ready", stage: null, error: null, runningAt: null }).where(eq(researchMaps.id, id));
  } catch (err) {
    const known = err instanceof MapError || err instanceof QuotaError;
    if (!known) console.error("map build", id, err);
    await db.update(researchMaps).set({ status: "failed", error: known ? (err as Error).message : "Building the map stopped unexpectedly. Try again.", runningAt: null }).where(eq(researchMaps.id, id));
  } finally {
    RUNNING.delete(id);
    await db.update(researchMaps).set({ runningAt: null }).where(eq(researchMaps.id, id)).catch(() => undefined);
  }
}

const strip = (w: Work): Omit<Work, "refs" | "related"> => {
  const { refs: _r, related: _rel, ...rest } = w;
  void _r;
  void _rel;
  return rest;
};

// ───────── Claude: themes and insights ─────────

const DESCRIBE_SYSTEM = `You are a senior researcher who reads citation maps of a literature and explains them to graduate students. You only say what the titles, years and abstracts support, and you mark suggestions as suggestions.`;

export async function describeMap(g: MapGraph): Promise<{ themes: { id: number; name: string; summary: string }[]; insights: MapInsights }> {
  const themes = g.clusters.map((c) => {
    const ns = g.nodes.filter((n) => n.cluster === c.id).sort((a, b) => b.score - a.score || b.citedBy - a.citedBy);
    return {
      id: c.id,
      years: [c.from, c.to],
      papers: ns.slice(0, 10).map((n) => ({ id: n.id, title: n.title, year: n.year, citedBy: n.citedBy, abstract: n.abstract?.slice(0, 260) })),
    };
  });
  const out = await claudeJson<{ themes?: { id?: number; name?: string; summary?: string }[]; overview?: string; bridges?: string; emerging?: string; gaps?: { title?: string; why?: string }[]; readingOrder?: { id?: string; why?: string }[] }>(
    DESCRIBE_SYSTEM,
    `${g.question ? `The person's research question: ${g.question}\n\n` : ""}A map of ${g.nodes.length} papers, grouped into themes by citation links.\n\nThemes:\n${JSON.stringify(themes)}\n\nBridge papers (linking themes): ${JSON.stringify(g.nodes.filter((n) => n.bridge).map((n) => ({ id: n.id, title: n.title, theme: n.cluster })))}\n\nFoundations (cited by much of the map): ${JSON.stringify(g.foundations.map((f) => ({ id: f.id, title: f.title, year: f.year })))}\n\nNewest work citing several map papers: ${JSON.stringify(g.frontier.map((f) => ({ id: f.id, title: f.title, year: f.year })))}\n\nReturn JSON only:\n{"themes":[{"id":0,"name":"a 2 to 6 word name for the theme","summary":"one or two sentences: what this group of papers studies and how"}],"overview":"three or four sentences: what this literature is about and how the themes relate","bridges":"one or two sentences on what the bridge papers connect","emerging":"one or two sentences on which theme is newest or growing, from the years","gaps":[{"title":"a possible research direction or gap, short","why":"what in the map suggests it (thin theme, themes not linked, old evidence, missing setting or method)"}],"readingOrder":[{"id":"W…","why":"why read it at this point"}]}\nNever refer to a theme by its number or id: always by the name you gave it, in quotes. Give 3 to 5 gaps and a reading order of 6 to 10 papers (foundations first, then the key paper of each theme, then the newest), using only ids listed above.`,
    3500,
  );
  const allIds = new Set([...g.nodes, ...g.foundations, ...g.frontier].map((n) => n.id));
  const names = new Map((out.themes ?? []).filter((t) => Number.isInteger(t.id) && t.name).map((t) => [Number(t.id), String(t.name).trim()]));
  const named = (s: string) =>
    s.replace(/\(?\bthemes?\s+((?:\d+\s*(?:,|and|&)?\s*)+)\)?/gi, (m, nums: string) => {
      const list = (nums.match(/\d+/g) ?? []).map((x) => names.get(Number(x))).filter(Boolean) as string[];
      return list.length ? list.map((x) => `"${x}"`).join(list.length > 2 ? ", " : " and ") : m;
    });
  const str = (v: unknown, n: number) => (typeof v === "string" ? named(v.trim()).slice(0, n) : "");
  return {
    themes: (out.themes ?? []).filter((t) => Number.isInteger(t.id)).map((t) => ({ id: Number(t.id), name: str(t.name, 80) || `Theme ${Number(t.id) + 1}`, summary: str(t.summary, 400) })),
    insights: {
      overview: str(out.overview, 1200),
      bridges: str(out.bridges, 500),
      emerging: str(out.emerging, 500),
      gaps: (out.gaps ?? []).map((x) => ({ title: str(x.title, 160), why: str(x.why, 400) })).filter((x) => x.title).slice(0, 6),
      readingOrder: (out.readingOrder ?? []).map((x) => ({ id: str(x.id, 20).toUpperCase(), why: str(x.why, 300) })).filter((x) => allIds.has(x.id)).slice(0, 12),
    },
  };
}

// ───────── maps ─────────

export async function createMap(db: DB, ownerId: string, input: { query?: string; projectId?: string; size?: number }) {
  const size = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(Number(input.size) || 50)));
  if (input.projectId) {
    const [p] = await db.select({ id: findProjects.id, title: findProjects.title }).from(findProjects).where(and(eq(findProjects.id, input.projectId), eq(findProjects.ownerId, ownerId)));
    if (!p) throw new MapError("Search not found.");
    const [m] = await db.insert(researchMaps).values({ ownerId, title: `Map: ${p.title}`.slice(0, 200), projectId: p.id, size }).returning({ id: researchMaps.id });
    return m.id;
  }
  const lines = (input.query ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw new MapError("Paste a DOI or the title of at least one paper.");
  if (lines.length > MAX_SEEDS) throw new MapError(`Up to ${MAX_SEEDS} papers at a time.`);
  const [m] = await db.insert(researchMaps).values({ ownerId, title: "New map", query: lines.join("\n"), size }).returning({ id: researchMaps.id });
  return m.id;
}

export async function listMaps(db: DB, ownerId: string) {
  return (await db.select().from(researchMaps).where(eq(researchMaps.ownerId, ownerId)).orderBy(desc(researchMaps.updatedAt))).map(asMap);
}

export async function getMap(db: DB, ownerId: string, id: string) {
  const [m] = await db.select().from(researchMaps).where(and(eq(researchMaps.id, id), eq(researchMaps.ownerId, ownerId)));
  return m ? asMap(m) : null;
}

export async function deleteMap(db: DB, ownerId: string, id: string) {
  await db.delete(researchMaps).where(and(eq(researchMaps.id, id), eq(researchMaps.ownerId, ownerId)));
}

export async function rebuildMap(db: DB, ownerId: string, id: string, size?: number) {
  const m = await getMap(db, ownerId, id);
  if (!m) throw new MapError("Map not found.");
  await db
    .update(researchMaps)
    .set({ status: "building", error: null, stage: "Starting", ...(size ? { size: Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(size))) } : {}) })
    .where(eq(researchMaps.id, id));
}

export const needsBuild = (m: ResearchMap) => m.status === "building" && (!m.runningAt || Date.now() - m.runningAt.getTime() > STALE_MS);

/** The map's own papers' statuses, refreshed from the search (papers added or read since it was built). */
export async function refreshStatuses(db: DB, m: ResearchMap) {
  if (!m.projectId || !m.graph) return m.graph;
  const project = await projectPapers(db, m.projectId);
  const byOa = new Map(project.filter((p) => p.openalexId).map((p) => [short(p.openalexId!), p]));
  const byDoi = new Map(project.filter((p) => p.doi).map((p) => [p.doi!, p]));
  for (const n of [...m.graph.nodes, ...m.graph.foundations, ...m.graph.frontier]) {
    const p = byOa.get(n.id) ?? (n.doi ? byDoi.get(n.doi) : undefined);
    if (p) Object.assign(n, { status: statusOf(p), paperId: p.id });
  }
  return m.graph;
}

/** "Add to my folder" from the map: the paper joins the search, to be downloaded and read. */
export async function addToProject(db: DB, ownerId: string, mapId: string, workId: string) {
  const m = await getMap(db, ownerId, mapId);
  if (!m?.projectId || !m.graph) throw new MapError("This map isn't linked to a Literature Retrieval search.");
  const n = [...m.graph.nodes, ...m.graph.foundations, ...m.graph.frontier].find((x) => x.id === workId);
  if (!n) throw new MapError("Paper not found on this map.");
  const existing = await db
    .select({ id: findPapers.id })
    .from(findPapers)
    .where(and(eq(findPapers.projectId, m.projectId), or(eq(findPapers.openalexId, n.id), n.doi ? eq(findPapers.doi, n.doi) : eq(findPapers.id, "-"))));
  if (existing.length) return existing[0].id;
  const [row] = await db
    .insert(findPapers)
    .values({ projectId: m.projectId, openalexId: n.id, doi: n.doi, title: n.title, authors: n.authors, year: n.year, venue: n.venue, abstract: n.abstract, citedBy: n.citedBy, pdfUrls: n.oaUrl ? [n.oaUrl] : [], screen: "keep", screenScore: 100, screenReason: "Added from the Research Map." })
    .returning({ id: findPapers.id });
  return row.id;
}

export async function mapsForProjects(db: DB, ownerId: string, projectIds: string[]) {
  if (!projectIds.length) return [];
  return db.select({ id: researchMaps.id, projectId: researchMaps.projectId }).from(researchMaps).where(and(eq(researchMaps.ownerId, ownerId), inArray(researchMaps.projectId, projectIds)));
}

// ───────── exports ─────────

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) || safe !== s ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function mapCsv(m: ResearchMap) {
  const g = m.graph!;
  const theme = new Map(g.clusters.map((c) => [c.id, c.name]));
  const lines = ["group,theme,title,authors,year,journal,citations,doi,open_access_pdf,your_status,openalex"];
  const row = (group: string, n: MapNode) => [group, n.cluster >= 0 ? theme.get(n.cluster) : "", n.title, n.authors.join("; "), n.year, n.venue, n.citedBy, n.doi ? `https://doi.org/${n.doi}` : "", n.oaUrl, n.status ?? "", `https://openalex.org/${n.id}`].map(cell).join(",");
  for (const n of [...g.nodes].sort((a, b) => a.cluster - b.cluster || b.score - a.score)) lines.push(row(n.seed ? "your paper" : "map", n));
  for (const n of g.foundations) lines.push(row("foundation", n));
  for (const n of g.frontier) lines.push(row("newest", n));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export function mapRis(m: ResearchMap) {
  const g = m.graph!;
  const out: string[] = [];
  for (const n of [...g.nodes, ...g.foundations, ...g.frontier]) {
    out.push("TY  - JOUR", `TI  - ${n.title}`);
    for (const a of n.authors) out.push(`AU  - ${a}`);
    if (n.year) out.push(`PY  - ${n.year}`);
    if (n.venue) out.push(`JO  - ${n.venue}`);
    if (n.doi) out.push(`DO  - ${n.doi}`);
    if (n.abstract) out.push(`AB  - ${n.abstract}`);
    out.push("ER  - ", "");
  }
  return out.join("\r\n");
}
