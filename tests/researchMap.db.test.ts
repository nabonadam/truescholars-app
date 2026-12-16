import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { buildMap, clusters, createMap, getMap, mapCsv, type MapEdge } from "@/server/researchMap";

let db: DB;
let owner: string;
beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "ama@example.com", name: "Ama", roles: ["CLIENT"] }).returning();
  owner = u.id;
  await d.insert(schema.toolAccess).values({ userId: u.id, tool: "find", trialStartedAt: new Date() });
});

/** A small fake literature: two communities (A: climate-migration, B: remittances), linked by one bridge. */
type W = { id: string; title: string; year: number; cites: number; refs: string[] };
const works: W[] = [];
const add = (id: string, title: string, year: number, cites: number, refs: string[]) => works.push({ id, title, year, cites, refs });
// classics everyone cites
add("W100", "Classic theory of migration", 1990, 5000, []);
add("W101", "Remittances classic", 1995, 3000, []);
// community A
for (let i = 1; i <= 8; i++) add(`W1${10 + i}`, `Climate and migration study ${i}`, 2010 + i, 50 + i, ["W100", "W1001", "W1002", i > 1 ? `W1${10 + i - 1}` : "W100"]);
// community B
for (let i = 1; i <= 8; i++) add(`W2${10 + i}`, `Remittance study ${i}`, 2008 + i, 40 + i, ["W101", "W2001", "W2002", i > 1 ? `W2${10 + i - 1}` : "W101"]);
// shared references inside each community
add("W1001", "Rainfall data paper", 2005, 200, ["W100"]);
add("W1002", "Mobility survey", 2006, 150, ["W100"]);
add("W2001", "Household survey", 2004, 180, ["W101"]);
add("W2002", "Money transfer methods", 2003, 120, ["W101"]);
// a bridge citing both communities, and recent work citing several
add("W300", "Climate, remittances and staying", 2020, 30, ["W111", "W112", "W211", "W212", "W100", "W101"]);
add("W400", "New frontier study", 2026, 2, ["W113", "W114", "W115"]);
const SEED = "W111";

const oaWork = (w: W) => ({ id: `https://openalex.org/${w.id}`, doi: `https://doi.org/10.1/${w.id.toLowerCase()}`, display_name: w.title, publication_year: w.year, cited_by_count: w.cites, authorships: [{ author: { display_name: `Author ${w.id}` } }], referenced_works: w.refs.map((r) => `https://openalex.org/${r}`), related_works: [], abstract_inverted_index: { About: [0], [w.title.split(" ")[0]]: [1] }, best_oa_location: { pdf_url: `https://oa.example.org/${w.id}.pdf` } });
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });

const fetcher = (async (input: RequestInfo | URL) => {
  const u = new URL(String(input));
  const filter = u.searchParams.get("filter") ?? "";
  if (u.pathname.startsWith("/works/doi:")) return json(oaWork(works.find((w) => w.id === SEED)!));
  if (u.pathname.match(/^\/works\/W\d+$/)) return json(oaWork(works.find((w) => w.id === u.pathname.split("/").pop())!));
  if (filter.startsWith("openalex:")) {
    const ids = filter.slice(9).split("|");
    return json({ results: works.filter((w) => ids.includes(w.id)).map(oaWork) });
  }
  if (filter.startsWith("cites:")) {
    const ids = filter.slice(6).split("|");
    return json({ results: works.filter((w) => w.refs.some((r) => ids.includes(r))).map(oaWork) });
  }
  if (u.searchParams.get("search")) return json({ results: [oaWork(works.find((w) => w.id === SEED)!)] });
  return new Response("{}", { status: 404 });
}) as typeof fetch;

describe("Research Map", () => {
  it("finds two communities in a graph", () => {
    const a = ["a1", "a2", "a3", "a4"];
    const b = ["b1", "b2", "b3", "b4"];
    const edges: MapEdge[] = [];
    for (const g of [a, b]) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) edges.push({ s: g[i], t: g[j], w: 0.5 });
    edges.push({ s: "a1", t: "b1", w: 0.05 });
    const c = clusters([...a, ...b], edges);
    expect(new Set(a.map((x) => c.get(x))).size).toBe(1);
    expect(new Set(b.map((x) => c.get(x))).size).toBe(1);
    expect(c.get("a1")).not.toBe(c.get("b1"));
  });

  it("builds a map from a paper: themes, foundations, frontier", async () => {
    await expect(createMap(db, owner, { query: "  " })).rejects.toThrow(/DOI or the title/);
    const id = await createMap(db, owner, { query: "10.1/w111", size: 20 });
    await buildMap(db, id, { fetcher, describe: async (g) => ({ themes: g.clusters.map((c) => ({ id: c.id, name: `Named ${c.id}`, summary: "About it." })), insights: { overview: "Two debates.", bridges: "", emerging: "", gaps: [{ title: "A gap", why: "Thin." }], readingOrder: [{ id: "W100", why: "Start here." }] } }) });
    const m = (await getMap(db, owner, id))!;
    expect(m.error).toBeNull();
    expect(m.status).toBe("ready");
    expect(m.title).toBe("Climate and migration study 1");
    const g = m.graph!;
    expect(g.nodes.find((n) => n.id === SEED)?.seed).toBe(true);
    expect(g.nodes.length).toBeGreaterThan(5);
    expect(g.nodes.length).toBeLessThanOrEqual(20);
    expect(g.edges.length).toBeGreaterThan(0);
    expect(g.clusters[0].name).toBe("Named 0");
    // the classic most of the map cites, kept outside the map, is a foundation
    const onMap = new Set(g.nodes.map((n) => n.id));
    expect(g.foundations.every((f) => !onMap.has(f.id))).toBe(true);
    expect(g.frontier.every((f) => !onMap.has(f.id))).toBe(true);
    expect(m.insights?.readingOrder[0].id).toBe("W100");
    expect(mapCsv(m)).toMatch(/your paper,.*Climate and migration study 1/);
  });

  it("builds a map from a search and marks the person's papers", async () => {
    const [p] = await db.insert(schema.findProjects).values({ ownerId: owner, title: "Climate migration", question: "How does climate shape migration?", planApproved: true, stage: "done" }).returning();
    await db.insert(schema.findPapers).values([
      { projectId: p.id, openalexId: "W111", title: "Climate and migration study 1", verdict: "include", screen: "keep", file: "downloaded", pdfKey: "k" },
      { projectId: p.id, openalexId: "W112", title: "Climate and migration study 2", verdict: "maybe", screen: "keep", file: "downloaded", pdfKey: "k2" },
    ]);
    const id = await createMap(db, owner, { projectId: p.id, size: 25 });
    await buildMap(db, id, { fetcher, describe: async () => ({ themes: [], insights: { overview: "", bridges: "", emerging: "", gaps: [], readingOrder: [] } }) });
    const g = (await getMap(db, owner, id))!.graph!;
    expect(g.question).toBe("How does climate shape migration?");
    expect(g.nodes.find((n) => n.id === "W111")).toMatchObject({ seed: true, status: "include" });
    expect(g.nodes.find((n) => n.id === "W112")).toMatchObject({ seed: true, status: "maybe" });
  });
});
