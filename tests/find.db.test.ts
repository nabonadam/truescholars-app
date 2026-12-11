import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import {
  cleanPlan,
  createProject,
  downloadPdf,
  folderZip,
  fulfilPaper,
  getProject,
  listPapers,
  markUnavailable,
  mergeFound,
  pdfLinksIn,
  papersCsv,
  requestPaper,
  retrievalQueue,
  runProject,
  safeUrl,
  savePlan,
  searchEuropePmc,
  searchOpenAlex,
  type Deps,
} from "@/server/find";
import { unzipSync } from "fflate";

const PDF = new Uint8Array(readFileSync("tests/fixtures/paper.pdf"));

let db: DB;
let owner: { id: string; roles: string[] };
let adminId: string;

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "kofi@example.com", name: "Kofi", roles: ["CLIENT"] }).returning();
  const [a] = await d.insert(schema.users).values({ email: "boss@example.com", name: "Boss", roles: ["CLIENT", "ADMIN"] }).returning();
  owner = { id: u.id, roles: u.roles };
  adminId = a.id;
  // a client needs the tool open (a trial) for the allowance checks
  await d.insert(schema.toolAccess).values({ userId: u.id, tool: "find", trialStartedAt: new Date() });
  process.env.ANTHROPIC_API_KEY = "test";
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_API_KEY;
});

const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
const pdf = () => new Response(PDF, { status: 200, headers: { "content-type": "application/pdf" } });

const OA = {
  results: [
    {
      id: "https://openalex.org/W1",
      doi: "https://doi.org/10.1000/OPEN.1",
      display_name: "Drought and migration in <i>northern</i> Ghana",
      publication_year: 2021,
      authorships: [{ author: { display_name: "Ama Owusu" } }, { author: { display_name: "Yaw Mensah" } }],
      primary_location: { source: { display_name: "Climate and Development" } },
      best_oa_location: { pdf_url: "https://open.example.org/1.pdf" },
      abstract_inverted_index: { Drought: [0], drives: [1], migration: [2] },
      cited_by_count: 40,
      ids: {},
    },
    { id: "https://openalex.org/W2", doi: "https://doi.org/10.1000/closed.2", display_name: "Rainfall and staying put", publication_year: 2019, authorships: [], cited_by_count: 10, ids: {} },
    { id: "https://openalex.org/W3", doi: null, display_name: "Cocoa prices in Ecuador", publication_year: 2020, authorships: [], ids: {} },
  ],
};
const EPMC = {
  resultList: {
    result: [
      // the same paper as W1, found again: merged, not duplicated
      { title: "Drought and migration in northern Ghana.", doi: "10.1000/open.1", pmid: "123", pmcid: "PMC9", isOpenAccess: "Y", authorString: "Owusu A, Mensah Y.", pubYear: "2021", abstractText: "Drought drives migration among smallholders in the Upper East.", citedByCount: 41 },
      { title: "Remittances and climate adaptation", doi: "10.1000/open.4", authorString: "Boateng K.", pubYear: "2022", fullTextUrlList: { fullTextUrl: [{ availability: "Open access", documentStyle: "pdf", url: "https://open.example.org/4.pdf" }] } },
    ],
  },
};

function fetcher(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.startsWith("https://api.openalex.org/works")) return json(OA);
    if (u.startsWith("https://www.ebi.ac.uk/europepmc")) return json(EPMC);
    if (u.startsWith("https://api.unpaywall.org/")) return json({ best_oa_location: null, oa_locations: [] });
    if (u.endsWith(".pdf") || u.includes("pdf=render")) return pdf();
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
}

const deps = (): Deps => ({
  fetcher: fetcher(),
  screen: async (_p, batch) => batch.map((x) => ({ id: x.id, score: /cocoa/i.test(x.title) ? 5 : 80, keep: !/cocoa/i.test(x.title), reason: /cocoa/i.test(x.title) ? "Off topic." : "On drought and mobility." })),
  broaden: async () => [],
  read: async (_p, paper) => ({ verdict: /remittances/i.test(paper.title) ? "maybe" : "include", breakdown: { reason: "Fits the criteria.", findings: "Drought raised out-migration." } }),
});

describe("Literature Retrieval", () => {
  it("cleans plans and refuses unsafe download addresses", () => {
    expect(cleanPlan({ queries: [" a b ", "", 3], yearFrom: 2025, yearTo: 2010, include: "x" })).toEqual({ queries: ["a b"], keywords: [], include: [], exclude: [], yearFrom: 2010, yearTo: 2025 });
    expect(safeUrl("https://europepmc.org/a.pdf")).toBe(true);
    for (const bad of ["http://localhost/x", "http://127.0.0.1/x", "http://10.0.0.5/x", "http://192.168.1.2/a", "file:///etc/passwd", "http://[::1]/"]) expect(safeUrl(bad)).toBe(false);
  });

  it("searches both databases and merges the same paper", async () => {
    const plan = cleanPlan({ queries: ["drought migration Ghana"] });
    const a = await searchOpenAlex("drought migration Ghana", plan, fetcher());
    const b = await searchEuropePmc("drought migration Ghana", plan, fetcher());
    expect(a[0]).toMatchObject({ doi: "10.1000/open.1", title: "Drought and migration in northern Ghana", abstract: "Drought drives migration", year: 2021 });
    const merged = mergeFound([a, b]);
    expect(merged).toHaveLength(4);
    const w1 = merged.find((m) => m.doi === "10.1000/open.1")!;
    expect(w1.pmid).toBe("123");
    expect(w1.abstract).toMatch(/smallholders/); // the longer abstract wins
    expect(w1.pdfUrls).toContain("https://europepmc.org/articles/PMC9?pdf=render");
  });

  it("only accepts real PDFs", async () => {
    const html = (async () => new Response("<html>login</html>", { status: 200 })) as unknown as typeof fetch;
    expect(await downloadPdf(["https://x.org/a.pdf"], html)).toBeNull();
    expect(await downloadPdf(["http://127.0.0.1/a.pdf", "https://x.org/a.pdf"], fetcher())).not.toBeNull();
  });

  it("finds the PDF behind journal and repository pages", async () => {
    const ojs = `<html><head><meta name="citation_pdf_url" content="https://ojs.example.org/index.php/jis/article/download/12/34"></head><body><a href="/index.php/jis/article/view/12/34" class="obj_galley_link pdf">PDF</a></body></html>`;
    expect(pdfLinksIn(ojs, "https://ojs.example.org/index.php/jis/article/view/12")).toEqual(["https://ojs.example.org/index.php/jis/article/download/12/34"]);
    const dspace = `<html><body><a href="/bitstream/handle/1840.20/38511/etd.pdf?sequence=1">View/Open</a><a href="http://127.0.0.1/x.pdf">x</a></body></html>`;
    expect(pdfLinksIn(dspace, "https://repository.example.edu/handle/1840.20/38511")).toEqual(["https://repository.example.edu/bitstream/handle/1840.20/38511/etd.pdf?sequence=1"]);
    // a landing page first, then the PDF it links to
    const site = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u === "https://doi.org/10.1/x") return new Response(ojs, { status: 200, headers: { "content-type": "text/html" } });
      if (u.includes("/article/download/12/34")) return pdf();
      return new Response("no", { status: 404 });
    }) as typeof fetch;
    expect(await downloadPdf(["https://doi.org/10.1/x"], site)).not.toBeNull();
  });

  it("searches more widely when papers run short", async () => {
    const id = await createProject(db, owner.id, "How does drought shape migration in northern Ghana?", 10);
    await savePlan(db, owner.id, id, { queries: ["drought migration Ghana"] }, 10, true);
    const asked: string[][] = [];
    await runProject(db, id, { ...deps(), broaden: async (_p, used) => (asked.push(used), asked.length === 1 ? ["climate mobility West Africa"] : []) });
    expect(asked[0]).toEqual(["drought migration Ghana"]);
    const p = (await getProject(db, owner.id, id))!;
    expect(p.plan?.more).toEqual(["climate mobility West Africa"]);
    expect(p.stage).toBe("done");
  });

  it("runs from question to folder, and sends papers with no free copy to the admin queue", async () => {
    await expect(createProject(db, owner.id, "short", 5)).rejects.toThrow(/research question/);
    await expect(createProject(db, owner.id, "How does drought shape migration in northern Ghana?", 80)).rejects.toThrow(/between 1 and 50/);
    const id = await createProject(db, owner.id, "How does drought shape migration in northern Ghana?", 3);
    await runProject(db, id, deps()); // nothing happens before the plan is approved
    expect(await listPapers(db, id)).toHaveLength(0);
    await savePlan(db, owner.id, id, { queries: ["drought migration Ghana"], include: ["Ghana or West Africa"] }, 3, true);
    await runProject(db, id, deps());

    const p = (await getProject(db, owner.id, id))!;
    expect(p.stage).toBe("done");
    expect(p.error).toBeNull();
    const papers = await listPapers(db, id);
    expect(papers).toHaveLength(4);
    const by = (t: RegExp) => papers.find((x) => t.test(x.title))!;
    expect(by(/cocoa/i).screen).toBe("drop");
    expect(by(/^Drought/).verdict).toBe("include");
    expect(by(/^Drought/).file).toBe("downloaded");
    expect(by(/Remittances/).verdict).toBe("maybe");
    // no free copy: closed, and queued for the admin because the search fell short of 3 included
    expect(by(/staying put/)).toMatchObject({ file: "closed", manual: "requested" });
    expect(p.progress).toMatchObject({ included: 1, maybe: 1, requested: 1 });

    // the admin sees whose it is, and is told
    const q = await retrievalQueue(db);
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ client: "Kofi", email: "kofi@example.com", project: "How does drought shape migration in northern Ghana" });
    const adminNotes = await db.select().from(schema.notifications).where((await import("drizzle-orm")).eq(schema.notifications.userId, adminId));
    expect(adminNotes.some((n) => n.link === "/admin/find")).toBe(true);

    // the admin uploads it: it is read and lands in the folder
    await expect(fulfilPaper(db, q[0].paperId, new TextEncoder().encode("not a pdf at all"))).rejects.toThrow(/isn't a PDF/);
    await fulfilPaper(db, q[0].paperId, PDF, deps());
    const after = await listPapers(db, id);
    expect(after.find((x) => /staying put/.test(x.title))).toMatchObject({ file: "uploaded", manual: "fulfilled", verdict: "include" });
    expect(await retrievalQueue(db)).toHaveLength(0);

    const zip = unzipSync((await folderZip(db, owner.id, id)).bytes);
    const names = Object.keys(zip);
    expect(names.filter((n) => n.startsWith("1 Included/"))).toHaveLength(2);
    expect(names.filter((n) => n.startsWith("2 Possibly relevant/"))).toHaveLength(1);
    expect(names).toEqual(expect.arrayContaining(["papers.csv", "references.ris", "README.txt"]));
    const csv = new TextDecoder().decode(await papersCsv(db, owner.id, id));
    expect(csv).toMatch(/include,Ama Owusu; Yaw Mensah,2021,Drought and migration in northern Ghana/);
    expect(csv).not.toMatch(/Cocoa/);
  });

  it("lets the client ask for one more paper and the admin decline it", async () => {
    const id = await createProject(db, owner.id, "How does drought shape migration in northern Ghana?", 1);
    await savePlan(db, owner.id, id, { queries: ["drought migration Ghana"] }, 1, true);
    await runProject(db, id, deps());
    const papers = await listPapers(db, id);
    // target 1 was met by the first paper read, so nothing went to the queue
    expect(papers.filter((x) => x.manual)).toHaveLength(0);
    const unread = papers.find((x) => x.screen === "keep" && !x.pdfKey)!;
    await requestPaper(db, owner.id, id, unread.id);
    expect(await retrievalQueue(db)).toHaveLength(1);
    await markUnavailable(db, unread.id, "Not held by any library we use");
    const x = (await listPapers(db, id)).find((y) => y.id === unread.id)!;
    expect(x).toMatchObject({ manual: "unavailable", manualNote: "Not held by any library we use" });
    // someone else can't touch it
    const [other] = await db.insert(schema.users).values({ email: "x@example.com", name: "X", roles: ["CLIENT"] }).returning();
    await expect(requestPaper(db, other.id, id, unread.id)).rejects.toThrow(/not found/i);
  });
});
