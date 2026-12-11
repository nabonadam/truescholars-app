import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import {
  type Deps,
  addNote,
  audioFor,
  chunkText,
  createDoc,
  feedToken,
  feedXml,
  getDoc,
  listChunks,
  makeFull,
  makeSummary,
  notesMarkdown,
  overlap,
  precleanPages,
  runDoc,
  sentenceStarts,
  setPron,
  speakable,
  voices,
  withCitations,
  numbered,
} from "@/server/listen";

const PDF = new Uint8Array(readFileSync("tests/fixtures/paper.pdf"));
let db: DB;
let owner: { id: string; roles: string[] };

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "ama@example.com", name: "Ama", roles: ["CLIENT"] }).returning();
  owner = { id: u.id, roles: u.roles };
  await d.insert(schema.toolAccess).values({ userId: u.id, tool: "listen", trialStartedAt: new Date() });
  process.env.AZURE_SPEECH_KEY = "k";
  process.env.AZURE_SPEECH_REGION = "eastus";
});
afterEach(() => {
  delete process.env.AZURE_SPEECH_KEY;
  delete process.env.AZURE_SPEECH_REGION;
});

describe("text for listening", () => {
  it("removes running headers, page numbers and broken words, and sets the reference list aside", () => {
    const head = "Journal of Rural Studies 12 (2021)";
    const pages = [
      `${head}\nIntroduction\nClimate stress shapes who can move and who must stay. This reli-\nability matters.\n1`,
      `${head}\nMethods\nWe interviewed 42 households.\n2`,
      `${head}\nResults\nMost households stayed.\n3`,
      `${head}\nDiscussion\nStaying is produced.\nReferences\nMensah, A. (2019). Staying. Journal.\n4`,
    ];
    const r = precleanPages(pages);
    expect(r.pages.join("\n")).not.toContain("Journal of Rural Studies");
    expect(r.pages[0]).toContain("This reliability matters.");
    expect(r.pages[0]).not.toMatch(/\n1$/);
    expect(r.pages[3]).toContain("Staying is produced.");
    expect(r.pages[3]).not.toContain("Mensah");
    expect(r.references).toMatch(/^References\nMensah/);
  });

  it("splits sentences without breaking on et al., e.g. or decimals", () => {
    const t = "Smith et al. found a rise of 0.5 points. Effects were small, e.g. in Accra. J. Mensah disagreed. The end.";
    const s = sentenceStarts(t).map((a, i, all) => t.slice(a, all[i + 1]).trim());
    expect(s).toEqual(["Smith et al. found a rise of 0.5 points.", "Effects were small, e.g. in Accra.", "J. Mensah disagreed.", "The end."]);
  });

  it("reads citations as the listener chooses", () => {
    const t = "Mobility is constrained ⟦c:Mensah & Owusu, 2019; Boateng et al., 2020, p. 4⟧. Adepoju ⟦y:2008⟧ argued otherwise ⟦n:12–15⟧.";
    expect(withCitations(t, "short")).toBe("Mobility is constrained (Mensah and Owusu; Boateng and colleagues). Adepoju argued otherwise.");
    expect(withCitations(t, "full")).toBe("Mobility is constrained (Mensah and Owusu, 2019; Boateng and colleagues, 2020, page 4). Adepoju (2008) argued otherwise (references 12 to 15).");
    expect(withCitations(t, "off")).toBe("Mobility is constrained. Adepoju argued otherwise.");
    const nat = "Mobility is constrained ⟦c:Mensah & Owusu, 2019|, as Mensah and Owusu found in 2019⟧. Adepoju ⟦y:2008|, writing in 2008,⟧ argued otherwise ⟦n:12|, as Smith and colleagues showed in 2018⟧.";
    expect(withCitations(nat, "natural")).toBe("Mobility is constrained, as Mensah and Owusu found in 2019. Adepoju, writing in 2008, argued otherwise, as Smith and colleagues showed in 2018.");
    expect(withCitations(nat, "full")).toBe("Mobility is constrained (Mensah and Owusu, 2019). Adepoju (2008) argued otherwise (reference 12).");
    // no narrator wording written: names and years still said
    expect(withCitations("It rose ⟦c:Ghana Statistical Service, 2021; Lee et al., 2020⟧.", "natural")).toBe("It rose, according to Ghana Statistical Service, 2021; and Lee and colleagues, 2020.");
    expect(numbered("a [1] b [2] c [3–5] d [6] e [7, 8]")).toBe(true);
    expect(numbered("(Smith, 2019) [sic]")).toBe(false);
    const many = "Shown widely ⟦c:A, 2001; B, 2002; C, 2003; D, 2004⟧.";
    expect(withCitations(many, "short")).toBe("Shown widely (A; B; 2 others).");
    // a citation never splits a sentence
    expect(sentenceStarts("It rose ⟦c:Smith, J. A. 2019. Rural. Accra⟧ sharply. Then it fell.")).toHaveLength(2);
  });

  it("chunks long text at sentence ends, applies pronunciations, and measures drift", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} talks about rural livelihoods in detail.`).join(" ");
    const parts = chunkText(long, 300);
    expect(parts.length).toBeGreaterThan(4);
    expect(parts.every((p) => p.length <= 300 && /\.$/.test(p))).toBe(true);
    expect(speakable("The GLSS and Nkrumah's GLSS7 data.", [{ term: "GLSS", say: "G L S S" }, { term: "Nkrumah", say: "en-KROO-mah" }])).toBe("The G L S S and en-KROO-mah's GLSS7 data.");
    expect(overlap("Households facing drought stress were least able to migrate away", "households facing drought stress were least able to migrate")).toBeGreaterThan(0.8);
    expect(overlap("Completely invented sentence about unicorns flying across beautiful mountains today", "households facing drought stress")).toBeLessThan(0.2);
  });
});

const stub = (): Deps => ({
  script: async (w, first) => ({
    ...(first ? { title: "Staying Behind: Climate and Mobility", authors: "Mensah and Owusu", year: 2021 } : {}),
    blocks: [
      { kind: "heading", text: first ? "1. Introduction" : "Results", page: w.from },
      // copy words from the window so the drift check passes
      { kind: "body", text: (w.text.replace(/\[\[page \d+\]\]/g, "").match(/[A-Za-z][^.!?]{20,200}[.!?]/g) ?? ["Nothing here at all for this test case today."]).slice(0, 3).join(" "), page: w.from },
      { kind: "table", text: "Table 1 shows the sample by district.", page: w.from },
      { kind: "body", text: "Unicorns quietly orbit Jupiter while composing symphonies about marmalade sandwiches.", page: w.from },
    ],
    pron: [{ term: "Nkrumah", say: "en-KROO-mah" }],
  }),
  summary: async () => "This article asks why some households stay. ".repeat(10),
  tts: async (_v, text, starts) => ({ bytes: new TextEncoder().encode(`ID3 audio ${text.slice(0, 20)}`), ms: 4000, marks: starts.map((c, i) => ({ c, t: i * 1000 })) }),
});

describe("Article Reader", () => {
  it("prepares an article, speaks it, summarises it and makes the MP3 and feed", async () => {
    await expect(createDoc(db, owner.id, new TextEncoder().encode("hello"), "x.pdf")).rejects.toThrow(/isn't a PDF/);
    const id = await createDoc(db, owner.id, PDF, "my_paper.pdf");
    await runDoc(db, id, stub());
    const d = (await getDoc(db, owner.id, id))!;
    expect(d.error).toBeNull();
    expect(d.status).toBe("ready");
    expect(d.title).toBe("Staying Behind: Climate and Mobility");
    expect(d.authors).toBe("Mensah and Owusu");
    expect(d.sections.map((s) => s.title)).toContain("Introduction");
    expect(d.pron).toEqual([{ term: "Nkrumah", say: "en-KROO-mah" }]);
    const chunks = await listChunks(db, id);
    expect(chunks.some((c) => c.kind === "table")).toBe(true);
    expect(chunks.some((c) => /Unicorns/.test(c.text))).toBe(false); // invented text is dropped
    expect(chunks.map((c) => c.n)).toEqual(chunks.map((_, i) => i));

    const v = voices()[0];
    const body = chunks.find((c) => c.kind === "body")!;
    const a = await audioFor(db, owner, id, "paper", body.n, v.id, stub());
    expect(a.ms).toBe(4000);
    expect(a.marks[0]).toEqual({ c: 0, t: 0 });
    const again = await audioFor(db, owner, id, "paper", body.n, v.id, { tts: async () => { throw new Error("should be cached"); } });
    expect(again.id).toBe(a.id);
    // listening minutes are counted
    const usage = await db.select().from(schema.aiUsage);
    expect(usage.some((u) => (u.units as Record<string, number>)["listen.minutes"] > 0)).toBe(true);

    await setPron(db, owner.id, id, [{ term: "Ghana", say: "GAH-nah" }]);
    expect(await db.select().from(schema.listenAudio)).toHaveLength(0); // spoken again with the new pronunciation

    await makeSummary(db, owner, id, stub());
    expect((await listChunks(db, id, "summary")).length).toBeGreaterThan(0);

    await makeFull(db, owner, id, v.id, stub());
    const full = (await getDoc(db, owner.id, id))!.full[`${v.id}~natural`];
    expect(full.status).toBe("ready");
    const token = await feedToken(db, owner.id);
    const xml = (await feedXml(db, token, "https://app.example.com"))!;
    expect(xml).toContain("<title>Staying Behind: Climate and Mobility</title>");
    expect(xml).toContain(`https://app.example.com/api/listen/feed/${token}/${id}?voice=${v.id}~natural`);
    expect(await feedXml(db, "wrong", "https://x")).toBeNull();

    await addNote(db, owner.id, id, { track: "paper", n: body.n, quote: "a quote", text: "Use in chapter 2" });
    const md = await notesMarkdown(db, owner.id, id);
    expect(md).toContain("> a quote");
    expect(md).toContain("Use in chapter 2");
  });

  it("explains a scanned PDF instead of failing silently", async () => {
    const { listenDocs } = schema;
    const id = await createDoc(db, owner.id, PDF, "scan.pdf");
    await runDoc(db, id, { ...stub(), script: async () => ({ blocks: [] }) });
    const d = (await getDoc(db, owner.id, id))!;
    expect(d.status).toBe("failed");
    expect(d.error).toMatch(/No readable text/);
    expect(listenDocs).toBeTruthy();
  });
});
