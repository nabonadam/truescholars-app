import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import {
  addPicked,
  authorsFromByline,
  cleanPicked,
  createConnectorToken,
  listConnections,
  parseReferences,
  pdfAllowed,
  revokeConnection,
  userForToken,
} from "@/server/connector";
import { createProject, titleSimilarity } from "@/server/find";

let db: DB;
let owner: { id: string; roles: string[] };

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "ama@example.com", name: "Ama", roles: ["CLIENT"] }).returning();
  owner = { id: u.id, roles: u.roles };
});

describe("connecting a browser", () => {
  it("keeps only a hash, finds the account from the token, and disconnects", async () => {
    const token = await createConnectorToken(db, owner.id, "Chrome on Windows");
    expect(token).toMatch(/^tsc_/);
    const rows = await db.select().from(schema.connectorTokens);
    expect(rows[0].tokenHash).not.toContain(token);
    expect((await userForToken(db, `Bearer ${token}`))?.id).toBe(owner.id);
    expect(await userForToken(db, "Bearer tsc_wrongwrongwrongwrongwrongwrong")).toBeNull();
    expect(await userForToken(db, token)).toBeNull(); // no "Bearer"
    const [c] = await listConnections(db, owner.id);
    expect(c.lastUsedAt).toBeTruthy();
    await revokeConnection(db, owner.id, c.id);
    expect(await userForToken(db, `Bearer ${token}`)).toBeNull();
  });
});

describe("what the person picked", () => {
  it("cleans results, takes DOIs from links and years from the authors line", () => {
    const [a, b] = cleanPicked([
      { title: "[PDF] Rainfall variability and farmer adaptation", url: "https://doi.org/10.1016/J.JRURSTUD.2021.01.002", byline: "A Mensah, K Owusu - Journal of Rural Studies, 2021 - Elsevier", citedBy: "41" },
      { title: "Hi" },
      { title: "Staying behind", url: "javascript:alert(1)", pdfUrl: "ftp://x" },
    ]);
    expect(a.title).toBe("Rainfall variability and farmer adaptation");
    expect(a.doi).toBe("10.1016/j.jrurstud.2021.01.002");
    expect(a.year).toBe(2021);
    expect(a.citedBy).toBe(41);
    expect(b.url).toBeUndefined();
    expect(b.pdfUrl).toBeUndefined();
    expect(authorsFromByline("A Mensah, K Owusu… - Journal of Rural Studies, 2021 - Elsevier")).toEqual(["A Mensah", "K Owusu"]);
  });
  it("downloads only from legal sources", () => {
    expect(pdfAllowed("https://www.jstage.jst.go.jp/article/x.pdf")).toBe(true);
    expect(pdfAllowed("https://ir.ucc.edu.gh/handle/123/file.pdf")).toBe(true);
    expect(pdfAllowed("https://sci-hub.se/10.1/x")).toBe(false);
    expect(pdfAllowed("https://www.researchgate.net/profile/x.pdf")).toBe(false);
    expect(pdfAllowed("https://libgen.is/x")).toBe(false);
    expect(pdfAllowed(undefined)).toBe(false);
  });
  it("reads RIS and BibTeX exports", () => {
    const ris = parseReferences("TY  - JOUR\nTI  - Climate and staying behind in Ghana\nAU  - Mensah, Ama\nAU  - Owusu, Kofi\nPY  - 2020\nDO  - 10.1080/17565529.2020.1734470\nJO  - Climate and Development\nER  - \n\nTY  - JOUR\nTI  - x\nER  - \n");
    expect(ris).toHaveLength(1);
    expect(ris[0]).toEqual(expect.objectContaining({ title: "Climate and staying behind in Ghana", year: 2020, doi: "10.1080/17565529.2020.1734470", venue: "Climate and Development", authors: ["Mensah, Ama", "Owusu, Kofi"] }));
    const bib = parseReferences(`@article{mensah2020,\n  title={Climate and {Staying} Behind in Ghana},\n  author={Mensah, Ama and Owusu, Kofi},\n  journal={Climate \\& Development},\n  year={2020},\n  doi={10.1080/17565529.2020.1734470}\n}\n@comment{x}\n@book{b, title="A book on migration", year=2019}`);
    expect(bib).toHaveLength(2);
    expect(bib[0]).toEqual(expect.objectContaining({ title: "Climate and Staying Behind in Ghana", year: 2020, venue: "Climate & Development", authors: ["Ama Mensah", "Kofi Owusu"] }));
    expect(bib[1].title).toBe("A book on migration");
  });
});

describe("adding to a search", () => {
  const REC = { title: "Rainfall variability and farmer adaptation in Northern Ghana", openalexId: "W1", doi: "10.1/x", authors: ["Ama Mensah"], year: 2021, venue: "Journal", abstract: "abs", citedBy: 4, pdfUrls: ["https://repo.example.edu/x.pdf"] };
  const lookup = async (ref: { title: string }) => (ref.title.startsWith("Rainfall") ? REC : null);

  it("matches records, keeps legal copies, skips duplicates, and still adds unmatched papers", async () => {
    const projectId = await createProject(db, owner.id, "How do farmers in northern Ghana adapt to rainfall variability?", 20);
    const picked = cleanPicked([
      { title: "Rainfall variability and farmer adaptation in Northern Ghana", pdfUrl: "https://sci-hub.se/x", url: "https://www.sciencedirect.com/science/article/pii/S1" },
      { title: "A local report on drought and staying put", pdfUrl: "https://ir.ucc.edu.gh/x.pdf", byline: "K Owusu - 2018 - ir.ucc.edu.gh" },
    ]);
    const r = await addPicked(db, owner, { projectId }, picked, "scholar", { lookup });
    expect(r.added).toHaveLength(2);
    expect(r.unmatched).toBe(1);
    const rows = await db.select().from(schema.findPapers).where(eq(schema.findPapers.projectId, projectId));
    const matched = rows.find((x) => x.openalexId === "W1")!;
    expect(matched.pdfUrls).toEqual(["https://repo.example.edu/x.pdf", "https://www.sciencedirect.com/science/article/pii/S1"]); // no sci-hub
    expect(matched.screenReason).toMatch(/^You added this from Google Scholar/);
    const local = rows.find((x) => !x.openalexId)!;
    expect(local.authors).toEqual(["K Owusu"]);
    expect(local.year).toBe(2018);
    // sending the same papers again adds nothing
    const again = await addPicked(db, owner, { projectId }, picked, "scholar", { lookup });
    expect(again.added).toHaveLength(0);
    expect(again.already).toBe(2);
  });

  it("makes a new search from the person's question, and refuses others' searches and ended trials", async () => {
    const r = await addPicked(db, owner, { question: "What shapes staying behind among farming households in Ghana?" }, cleanPicked([{ title: "Rainfall variability and farmer adaptation in Northern Ghana" }]), "page", { lookup });
    const [p] = await db.select().from(schema.findProjects).where(eq(schema.findProjects.id, r.projectId));
    expect(p.ownerId).toBe(owner.id);
    await expect(addPicked(db, owner, { question: "too short" }, cleanPicked([{ title: "Some paper title here" }]), "page", { lookup })).rejects.toThrow(/full sentence/);
    await expect(addPicked(db, owner, { projectId: "nope" }, cleanPicked([{ title: "Some paper title here" }]), "page", { lookup })).rejects.toThrow(/doesn't exist/);
    await db.update(schema.toolAccess).set({ trialStartedAt: new Date(Date.now() - 60 * 86400_000) }).where(eq(schema.toolAccess.userId, owner.id));
    await expect(addPicked(db, owner, { projectId: r.projectId }, cleanPicked([{ title: "Some paper title here" }]), "page", { lookup })).rejects.toThrow(/trial has ended/);
  });

  it("compares titles by shared words", () => {
    expect(titleSimilarity("rainfall and farmers in ghana", "rainfall and farmers in ghana")).toBe(1);
    expect(titleSimilarity("rainfall and farmers in ghana", "migration of nurses")).toBe(0);
  });
});

describe("the extension on a Google Scholar page", () => {
  const PAGE = `<!doctype html><html><body><div id="gs_res_ccl_mid">
    <div class="gs_r gs_or gs_scl" data-cid="abc">
      <div class="gs_ggs gs_fl"><div class="gs_ggsd"><div class="gs_or_ggsm"><a href="https://ir.ucc.edu.gh/paper.pdf"><span class="gs_ctg2">[PDF]</span> ucc.edu.gh</a></div></div></div>
      <div class="gs_ri">
        <h3 class="gs_rt"><a href="https://doi.org/10.1/abc">Climate stress and staying behind in northern Ghana</a></h3>
        <div class="gs_a">A Mensah, K Owusu - Climate and Development, 2020 - Taylor &amp; Francis</div>
        <div class="gs_rs">Why some households stay when the rains fail…</div>
        <div class="gs_fl gs_flb"><a href="/scholar?cites=123&amp;hl=en">Cited by 1,204</a> <a href="/scholar?q=related:abc">Related articles</a></div>
      </div>
    </div>
    <div class="gs_r gs_or gs_scl" data-cid="def">
      <div class="gs_ri"><h3 class="gs_rt"><span class="gs_ctu"><span class="gs_ct1">[CITATION]</span></span> Migration and the environment in West Africa</h3><div class="gs_a">B Black - 2011</div></div>
    </div>
  </div></body></html>`;

  it("reads each result as shown, and adds a button to each without searching anything", async () => {
    const dom = new JSDOM(PAGE, { url: "https://scholar.google.com/scholar?q=staying+behind", runScripts: "outside-only" });
    const sent: { type: string }[] = [];
    const w = dom.window as unknown as Record<string, unknown> & { eval: (s: string) => unknown };
    w.__TTS_TEST = true;
    w.chrome = { runtime: { sendMessage: (m: { type: string }, cb: (r: unknown) => void) => { sent.push(m); cb(m.type === "me" ? { error: "not-connected" } : {}); } } };
    w.eval(readFileSync("extension/scholar.js", "utf8"));
    await new Promise((r) => setTimeout(r, 10));
    const read = w.__ttsRead as (el: Element) => Record<string, unknown>;
    const [a, b] = [...dom.window.document.querySelectorAll(".gs_r")];
    expect(read(a)).toEqual({
      title: "Climate stress and staying behind in northern Ghana",
      url: "https://doi.org/10.1/abc",
      pdfUrl: "https://ir.ucc.edu.gh/paper.pdf",
      byline: "A Mensah, K Owusu - Climate and Development, 2020 - Taylor & Francis",
      snippet: "Why some households stay when the rains fail…",
      citedBy: 1204,
    });
    expect(read(b)).toEqual(expect.objectContaining({ title: "Migration and the environment in West Africa", url: undefined }));
    expect(dom.window.document.querySelectorAll(".tts-add")).toHaveLength(2);
    expect(dom.window.document.querySelector(".tts-bar")?.textContent).toContain("Connect");
    // on load it only asks the extension who is connected: no requests to Scholar or anywhere else
    expect(sent.map((m) => m.type)).toEqual(["me", "getSearch"]);
  });
});
