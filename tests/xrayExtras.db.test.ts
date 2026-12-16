import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { createXray, getXray, runXray, type Readers } from "@/server/xray";
import {
  boxesFor,
  briefingVoices,
  citeForms,
  compareCsv,
  createCompare,
  getCompare,
  highlightedPdf,
  makeBriefing,
  makeCite,
  makeLevel,
  makeMethod,
  makeReplicate,
  makeViva,
  markViva,
  marksOf,
  namesFor,
  papersOf,
  referenceEntry,
  rerunIntake,
  runCompare,
  startBriefing,
  surnamesOf,
} from "@/server/xrayExtras";

const PDF = new Uint8Array(readFileSync("tests/fixtures/paper.pdf"));
let db: DB;
let owner: { id: string; roles: string[] };

// the AI, answering by tool name
const ANSWERS: Record<string, unknown> = {};
const calls: string[] = [];
beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "ama@example.com", name: "Ama", roles: ["CLIENT"] }).returning();
  owner = { id: u.id, roles: u.roles };
  calls.length = 0;
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      const name = body.tools[0].name as string;
      calls.push(name);
      return new Response(JSON.stringify({ content: [{ type: "tool_use", input: ANSWERS[name] }], usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const READERS: Readers = {
  argument: async () =>
    ({
      meta: { title: "Rainfall variability and farmer adaptation in Northern Ghana", authors: "Ama Mensah, Kofi Owusu", year: 2021, design: "Qualitative interview study", designKind: "qualitative", oneLine: "Farmers adapt to later rains, but poorer households can't.", field: "Geography" },
      summary: [{ text: "Farmers noticed later rains.", quote: "Farmers reported later onset of rains and shorter seasons", page: 1 }],
      claim: { text: "Resources decide who adapts", quote: "Adaptation was shaped by access to credit, land and labour", page: 2 },
      points: [{ text: "Rains start later", strength: "strong", why: "Many farmers said so.", evidence: [{ kind: "quote", text: "Late May rather than April", quote: "Farmers said the rains now start in late May rather than April", page: 2 }] }],
      design: { stages: [{ stage: "participants", label: "40 farmers", quote: "We conducted semi-structured interviews with 40 smallholder farmers", page: 2 }], flow: [], places: ["Upper West Region"], period: "2019", ethics: "not reported" },
      limitations: [{ text: "Only two districts", quote: "Invented limitation sentence that is not in the paper at all", page: 2 }],
    }) as never,
  results: async () => ({ charts: [], findings: [{ text: "Poorer households lacked resources", quote: "poorer households lacked the resources to adap", page: 1 }] }) as never,
  appraisal: async () => ({ checklist: "casp_qual", items: [{ answer: "yes", note: "Clear aim" }, { answer: "no", note: "No reflexivity", quote: "We conducted semi-structured interviews with 40 smallholder farmers", page: 2 }], glossary: [], quiz: [] }) as never,
};

async function readyXray(name = "paper.pdf", ref?: string) {
  const id = await createXray(db, owner.id, PDF, name, ref ? { kind: "listen", ref } : { kind: "upload" });
  await runXray(db, id, READERS);
  return id;
}

describe("citing the paper", () => {
  it("reads surnames however the authors are printed", () => {
    expect(surnamesOf("Ama Mensah, Kofi Owusu")).toEqual(["Mensah", "Owusu"]);
    expect(surnamesOf("Mensah, A. and Owusu, K.")).toEqual(["Mensah", "Owusu"]);
    expect(surnamesOf("Nancy Marie Arthur and Flynn, Sarah")).toEqual(["Arthur", "Flynn"]);
    expect(surnamesOf("Ugwu, D. N.; Adamuti-Trache, M.; Lee, J.")).toEqual(["Ugwu", "Adamuti-Trache", "Lee"]);
  });
  it("follows APA and Harvard for names, pages and the reference entry", () => {
    expect(namesFor(["Mensah", "Owusu"], "apa", true)).toBe("Mensah & Owusu");
    expect(namesFor(["Mensah", "Owusu"], "apa", false)).toBe("Mensah and Owusu");
    expect(namesFor(["A", "B", "C"], "apa", false)).toBe("A et al.");
    expect(namesFor(["A", "B", "C"], "harvard", false)).toBe("A, B and C");
    const c = { ref: { surnames: ["Mensah", "Owusu"], authors: ["Mensah, A.", "Owusu, K."], year: 2021, title: "Rainfall variability", journal: "Journal of Rural Studies", volume: "82", issue: "1", pages: "10-20", doi: "10.1/x" }, lines: [] };
    const line = { kind: "finding" as const, verb: "found", text: "rains now start in late May", quote: { text: "the rains now start in late May rather than April", page: 2, check: "exact" as const } };
    const apa = citeForms(c, line, "apa");
    expect(apa.narrative).toBe("Mensah and Owusu (2021) found that rains now start in late May (p. 2).");
    expect(apa.paren).toBe("Rains now start in late May (Mensah & Owusu, 2021, p. 2).");
    expect(apa.direct).toContain('wrote that "the rains now start in late May rather than April" (p. 2)');
    expect(citeForms(c, line, "harvard").narrative).toBe("Mensah and Owusu (2021, p. 2) found that rains now start in late May.");
    expect(citeForms(c, { ...line, quote: { ...line.quote, check: "close" } }, "apa").direct).toBeNull(); // only exact wording is quoted
    expect(referenceEntry(c.ref, "apa")).toBe("Mensah, A., & Owusu, K. (2021). Rainfall variability. Journal of Rural Studies, 82(1), 10-20. https://doi.org/10.1/x");
    expect(referenceEntry(c.ref, "harvard")).toBe("Mensah, A. and Owusu, K. (2021) 'Rainfall variability', Journal of Rural Studies, 82(1), pp. 10-20. doi:10.1/x");
  });
  it("writes citation sentences once, checks their quotes, and keeps them", async () => {
    const id = await readyXray();
    ANSWERS.citations = {
      ref: { surnames: ["Mensah", "Owusu"], year: 2021, title: "Rainfall variability and farmer adaptation in Northern Ghana", journal: "Journal of Rural Studies", doi: "https://doi.org/10.1016/j.jrurstud.2021.01.002" },
      lines: [
        { kind: "finding", verb: "found", text: "Rains now start in late May rather than April.", quote: "Farmers said the rains now start in late May rather than April", page: 2 },
        { kind: "claim", verb: "argued", text: "invented", quote: "A sentence the paper never printed anywhere", page: 1 },
        { kind: "method", text: "" },
      ],
    };
    const c = await makeCite(db, owner, id);
    expect(c.ref.doi).toBe("10.1016/j.jrurstud.2021.01.002");
    expect(c.lines).toHaveLength(2);
    expect(c.lines[0].text).toBe("rains now start in late May rather than April");
    expect(c.lines[0].quote).toEqual(expect.objectContaining({ page: 2, check: "exact" }));
    expect(c.lines[1].quote!.check).toBe("missing");
    await makeCite(db, owner, id);
    expect(calls.filter((n) => n === "citations")).toHaveLength(1); // kept, not rewritten
    expect((await getXray(db, owner.id, id))!.extras.cite!.lines).toHaveLength(2);
  });
});

describe("borrowing the method and rerunning the model", () => {
  it("pulls out instruments, measures and the model, plans a replication, and fills the Statistics intake", async () => {
    const id = await readyXray();
    ANSWERS.method_kit = {
      instruments: [{ name: "Interview guide", kind: "interview", source: "developed by the authors", items: [{ text: "When do the rains start now?" }] }],
      measures: [{ variable: "Adoption", role: "outcome", how: "Whether the farmer planted drought-tolerant maize", quote: "drought-tolerant maize and diversifying livelihoods", page: 1 }],
      sample: { size: "40", unit: "smallholder farmers", how: "two districts" },
      analysis: ["Thematic coding"],
      model: { method: "Logistic regression", outcome: "Adoption (yes/no)", predictors: ["Credit"], controls: ["Sex"], instruction: "Run a logistic regression of adoption on credit, controlling for sex.", notes: "" },
      reuse: ["The interview guide"],
    };
    const m = await makeMethod(db, owner, id);
    expect(m.instruments[0].items[0].text).toMatch(/rains start/);
    expect(m.measures[0].quote!.page).toBe(1);
    expect(m.model!.method).toBe("Logistic regression");
    ANSWERS.replication_plan = { steps: [{ title: "Sample", text: "Draw 40 households in Bawku." }], adapt: ["Translate into Kusaal"], risks: ["Rainy-season access"] };
    await expect(makeReplicate(db, owner, id, "")).rejects.toThrow(/where you'd run it/);
    const plan = await makeReplicate(db, owner, id, "Upper East Region, Ghana");
    expect(plan.steps[0].title).toBe("Sample");
    const x = (await getXray(db, owner.id, id))!;
    const intake = rerunIntake(x as never, x.extras.method!.model!);
    expect(intake.description).toContain("Logistic regression");
    expect(intake.description).toContain("Match their variables");
    expect(intake.mode).toBe("describe");
  });
});

describe("reading levels and viva practice", () => {
  it("rewrites at a level once, and keeps master's as the original", async () => {
    const id = await readyXray();
    ANSWERS.rewrite = { oneLine: "When rain comes late, farmers with money cope better.", summary: ["People saw the rain come later."], claim: "Money decides who copes", points: ["Rain starts later now"] };
    const school = await makeLevel(db, owner, id, "school");
    expect(school.claim).toBe("Money decides who copes");
    const masters = await makeLevel(db, owner, id, "masters");
    expect(masters.claim).toBe("Resources decide who adapts");
    await makeLevel(db, owner, id, "school");
    expect(calls.filter((n) => n === "rewrite")).toHaveLength(1);
  });
  it("asks examiner questions and marks answers against the paper", async () => {
    const id = await readyXray();
    ANSWERS.viva = { questions: [{ q: "Why interviews?", kind: "design", key: ["Explores perceptions"], page: 2 }] };
    const v = await makeViva(db, owner, id);
    expect(v.questions).toHaveLength(1);
    ANSWERS.mark = { score: 7, verdict: "Good.", good: ["Named perceptions"], missing: [] };
    await expect(markViva(db, owner, id, 0, "no")).rejects.toThrow(/answer first/);
    const m = await markViva(db, owner, id, 0, "Because they wanted farmers' own perceptions of rainfall.");
    expect(m.score).toBe(3); // clamped
    expect(m.page).toBe(2);
  });
});

describe("the audio briefing", () => {
  it("picks two voices from one service, writes a two-host script and records it", async () => {
    expect(briefingVoices([])).toBeNull();
    vi.stubEnv("ELEVENLABS_API_KEY", "k");
    const pair = briefingVoices()!;
    expect(pair[0].provider).toBe(pair[1].provider);
    expect(new Set(pair.map((v) => v.gender)).size).toBe(2);
    const id = await readyXray();
    expect(await startBriefing(db, owner, id)).toBe(true);
    expect(await startBriefing(db, owner, id)).toBe(false); // already recording
    ANSWERS.briefing = { turns: [0, 1, 0, 1, 0].map((who, i) => ({ who, text: `Turn ${i}` })) };
    const spoken: string[] = [];
    await makeBriefing(db, owner.id, id, { speak: async (v, text) => (spoken.push(`${v.name}:${text}`), { bytes: new Uint8Array([1, 2, 3]), ms: 1000, marks: [] }) });
    const b = (await getXray(db, owner.id, id))!.extras.briefing!;
    expect(b.status).toBe("ready");
    expect(b.ms).toBe(5000);
    expect(spoken[0]).toBe(`${pair[0].name}:Turn 0`);
    expect(spoken[1]).toBe(`${pair[1].name}:Turn 1`);
  });
});

describe("the highlighted PDF", () => {
  it("finds a quote's rectangles on the page from the PDF's text pieces", () => {
    const items = [
      { str: "Farmers said the rains now start in late May rather", transform: [10, 0, 0, 10, 72, 700], width: 300, height: 10 },
      { str: "than April, and dry spells are longer.", transform: [10, 0, 0, 10, 72, 686], width: 220, height: 10 },
    ];
    const boxes = boxesFor(items, "the rains now start in late May rather than April");
    expect(boxes).toHaveLength(2);
    expect(boxes[0].x).toBeGreaterThan(72);
    expect(boxes[1].x).toBe(72);
    expect(boxesFor(items, "nothing like this is on the page at all here")).toEqual([]);
  });
  it("highlights only found quotes, adds margin notes and a key page in front", async () => {
    const id = await readyXray();
    const x = (await getXray(db, owner.id, id))!;
    const marks = marksOf(x.data!);
    expect(marks.some((m) => m.title === "Main claim")).toBe(true);
    expect(marks.some((m) => m.title.startsWith("Limitation"))).toBe(false); // that quote isn't in the paper
    expect(marks.some((m) => m.title.startsWith("Quality check"))).toBe(true);
    const bytes = await highlightedPdf(db, owner.id, id);
    const out = await PDFDocument.load(bytes);
    expect(out.getPageCount()).toBe(3);
    const annots = out.getPages()[2].node.Annots();
    expect(annots?.size()).toBeGreaterThan(0);
  });
});

describe("comparing papers", () => {
  it("needs two finished X-rays, maps the AI's paper ids back, and exports the matrix", async () => {
    const a = await readyXray("a.pdf", "a");
    const b = await readyXray("b.pdf", "b");
    await expect(createCompare(db, owner.id, [a])).rejects.toThrow(/at least two/);
    const cid = await createCompare(db, owner.id, [a, b, a]);
    ANSWERS.compare = {
      synthesis: "Both find later rains.",
      relations: [{ a: "P1", b: "P2", kind: "agree", about: "later rains", why: "Same finding" }, { a: "P1", b: "P9", kind: "agree" }],
      themes: [{ theme: "Later rains", stances: [{ id: "P1", stance: "supports", note: "Late May" }, { id: "P2", stance: "challenges" }] }],
      gaps: ["No women-only sample"],
      methods: "Both qualitative.",
    };
    await runCompare(db, cid);
    const c = (await getCompare(db, owner.id, cid))!;
    expect(c.status).toBe("ready");
    expect(c.result!.relations).toEqual([expect.objectContaining({ a, b, kind: "agree" })]);
    expect(c.result!.themes[0].stances.map((s) => s.stance)).toEqual(["supports", "challenges"]);
    const csv = compareCsv(await papersOf(db, owner.id, c.xrayIds), c.result);
    expect(csv.split("\n")).toHaveLength(3);
    expect(csv).toContain("Theme: Later rains");
    expect(csv).toContain("supports: Late May");
  });
});
