import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { type Readers, assemble, createXray, getXray, locate, numberInPaper, paperNumbers, paperText, runXray, xrayAccess, xrayMarkdown } from "@/server/xray";

const PDF = new Uint8Array(readFileSync("tests/fixtures/paper.pdf"));
let db: DB;
let owner: { id: string; roles: string[] };

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "ama@example.com", name: "Ama", roles: ["CLIENT"] }).returning();
  owner = { id: u.id, roles: u.roles };
});

const PAGES = [
  "Rainfall variability and farmer adaptation\nThis study examines how smallholder farmers in Northern Ghana perceive and re-\nspond to rainfall variability.",
  "We conducted semi-structured interviews with 40 smallholder farmers in two districts.\nTable 2. Odds of adopting drought-tolerant maize\nCredit access 2.41 (1.30–4.47)\nFemale head .58 (0.35–0.96)\nLand owned 1.04 (0.88–1.22)",
  "Adaptation was shaped by access to credit, land and labour; women farmers faced the greatest constraints.\nReferences\nBlack, R. (2011) Migration and global environmental change.",
];

describe("finding the paper's own words", () => {
  it("finds a quote word for word, across line breaks and hyphenation, and gives its page", () => {
    expect(locate("We conducted semi-structured interviews with 40 smallholder farmers", PAGES)).toEqual(expect.objectContaining({ page: 2, check: "exact" }));
    // the PDF broke "respond" over a line; punctuation and quotes differ
    expect(locate("“how smallholder farmers in Northern Ghana perceive and respond”", PAGES).check).not.toBe("missing");
    expect(locate("women farmers faced the greatest constraints", PAGES)).toEqual(expect.objectContaining({ page: 3, check: "exact" }));
  });
  it("accepts an ellipsis when every part is on the page, in order", () => {
    expect(locate("Adaptation was shaped by access to credit … women farmers faced the greatest constraints", PAGES)).toEqual(expect.objectContaining({ page: 3, check: "exact" }));
  });
  it("marks a light paraphrase as close and an invented quote as missing (keeping the AI's page)", () => {
    expect(locate("We conducted semi-structured interviews with forty smallholder farmers in two districts", PAGES).check).toBe("close");
    expect(locate("Farmers overwhelmingly migrated to Accra during the drought years", PAGES, 2)).toEqual(expect.objectContaining({ page: 2, check: "missing" }));
  });
  it("finds chart numbers however the paper prints them", () => {
    const nums = paperNumbers(PAGES);
    expect(numberInPaper(2.41, nums)).toBe(true);
    expect(numberInPaper(0.58, nums)).toBe(true); // printed ".58"
    expect(numberInPaper(4.47, nums)).toBe(true); // after an en dash
    expect(numberInPaper(-0.58, nums)).toBe(true);
    expect(numberInPaper(3.9, nums)).toBe(false);
  });
  it("sends the text with page markers and without the reference list", () => {
    const t = paperText(PAGES);
    expect(t).toContain("=== Page 2 ===");
    expect(t).not.toContain("Black, R.");
  });
});

const RAW = {
  arg: {
    meta: { title: "Rainfall variability and farmer adaptation", authors: "Mensah, A. and Owusu, K.", year: 2021, design: "Qualitative interview study", designKind: "qualitative", oneLine: "Farmers adapt to erratic rain, but credit decides who can.", field: "Geography", keywords: ["adaptation"] },
    summary: [{ text: "The study asks how farmers respond to rainfall variability.", quote: "how smallholder farmers in Northern Ghana perceive and respond to rainfall variability", page: 1 }],
    claim: { text: "Access to credit shapes who can adapt", quote: "Adaptation was shaped by access to credit, land and labour", page: 3 },
    points: [
      { text: "Credit makes adoption likelier", strength: "strong", why: "Clear odds ratio.", evidence: [{ kind: "data", text: "OR 2.41 (Table 2)", quote: "Credit access 2.41 (1.30–4.47)", page: 2 }] },
      { text: "Migration is the main response", strength: "strong", why: "Said so.", evidence: [{ kind: "quote", text: "Farmers moved", quote: "Farmers overwhelmingly migrated to Accra during the drought years", page: 2 }] },
      { text: "Women face constraints", strength: "moderate", why: "Interviews only." },
    ],
    pushback: [{ text: "Small sample", strength: "moderate", why: "40 farmers" }],
    design: { stages: [{ stage: "participants", label: "40 farmers", detail: "Two districts", quote: "interviews with 40 smallholder farmers in two districts", page: 2 }, { stage: "nonsense", label: "Thematic analysis" }], flow: [{ label: "Interviewed", n: 40 }], places: ["Upper West Region"], period: "2019", ethics: "not reported" },
  },
  res: {
    charts: [
      { title: "Odds of adopting drought-tolerant maize", source: "Table 2", page: 2, kind: "estimate", measure: "Odds ratio", rows: [{ label: "Credit access", value: 2.41, low: 1.3, high: 4.47, sig: true }, { label: "Female head", value: 0.58, low: 0.35, high: 0.96, sig: true }, { label: "Land owned", value: 1.04, low: 0.88, high: 1.22 }, { label: "Invented row", value: 3.9 }] },
      { title: "Too small", kind: "share", rows: [{ label: "Only one", value: 4 }] },
    ],
    findings: [{ text: "Credit matters", quote: "Adaptation was shaped by access to credit", page: 3 }],
  },
  app: {
    checklist: "casp_qual",
    items: [{ answer: "yes", note: "Aim stated.", quote: "This study examines how smallholder farmers", page: 1 }, { answer: "partly", note: "OK" }, { answer: "bogus" }],
    strengths: ["Clear aim"],
    weaknesses: ["Small sample"],
    verdict: "Credible for the two districts.",
    glossary: [{ term: "Odds ratio", plain: "How much likelier something is.", kind: "statistic", page: 2 }, { term: "", plain: "x" }],
    quiz: [{ q: "How many farmers?", options: ["20", "40", "60", "80"], answer: 1, why: "Page 2." }, { q: "Broken", options: ["a"], answer: 3 }],
  },
};

describe("building the X-ray", () => {
  it("checks quotes and numbers, downgrades unsupported points and cleans what the AI returns", () => {
    const d = assemble(PAGES, RAW as never, { title: "fallback" });
    expect(d.argument.claim.quote).toEqual(expect.objectContaining({ page: 3, check: "exact" }));
    const [credit, migration, women] = d.argument.points;
    expect(credit.strength).toBe("strong");
    expect(migration.strength).toBe("moderate"); // its evidence isn't in the paper
    expect(migration.why).toMatch(/couldn't be found/);
    expect(women.strength).toBe("weak"); // no evidence at all
    // charts: one kept (the one-row chart dropped), the invented row flagged, a log scale for odds ratios
    expect(d.results.charts).toHaveLength(1);
    const c = d.results.charts[0];
    expect(c.nullValue).toBe(1);
    expect(c.log).toBe(true);
    expect(c.rows.find((r) => r.label === "Invented row")!.found).toBe(false);
    expect(c.rows.find((r) => r.label === "Female head")!.found).toBe(true);
    expect(c.checked).toBe(0.75);
    // the appraisal uses the checklist's own questions, unknown answers become "can't tell"
    expect(d.appraisal.toolName).toMatch(/CASP/);
    expect(d.appraisal.items).toHaveLength(10);
    expect(d.appraisal.items[2].answer).toBe("unclear");
    expect(d.appraisal.met).toBe(1.5);
    expect(d.design.stages[1].stage).toBe("data");
    expect(d.glossary).toHaveLength(1);
    expect(d.quiz).toHaveLength(1);
    expect(d.checks.quotes).toBeGreaterThan(5);
    expect(d.checks.found).toBe(d.checks.quotes - 1);
    expect(d.checks.numbersFound).toBe(d.checks.numbers - 1);
  });
});

describe("odd shapes from the AI", () => {
  it("reads lists sent as JSON text, and ignores fields that aren't lists", () => {
    const arg = { ...RAW.arg, points: JSON.stringify(RAW.arg.points), assumptions: "none", design: { ...RAW.arg.design, stages: JSON.stringify(RAW.arg.design.stages) } };
    const res = { charts: JSON.stringify(RAW.res.charts), findings: 7 };
    const d = assemble(PAGES, { arg, res, app: { ...RAW.app, items: JSON.stringify(RAW.app.items) } } as never, { title: "t" });
    expect(d.argument.points).toHaveLength(3);
    expect(d.argument.assumptions).toEqual([]);
    expect(d.design.stages).toHaveLength(2);
    expect(d.results.charts).toHaveLength(1);
    expect(d.results.findings).toEqual([]);
    expect(d.appraisal.items[0].answer).toBe("yes");
  });
});

describe("running an X-ray", () => {
  const stub: Readers = {
    argument: async (text) => {
      expect(text).toContain("=== Page 1 ===");
      return { ...RAW.arg, meta: { ...RAW.arg.meta, title: "Rainfall variability and farmer adaptation in Northern Ghana" } } as never;
    },
    results: async (_t, pdf) => {
      expect(pdf).not.toBeNull(); // a short PDF is sent as a document so tables are read as tables
      return RAW.res as never;
    },
    appraisal: async (_t, kind) => {
      expect(kind).toBe("qualitative");
      return RAW.app as never;
    },
  };

  it("reads an uploaded PDF into a ready X-ray, titled from the paper, and exports it", async () => {
    expect((await xrayAccess(db, owner)).ok).toBe(true); // someone new gets the Literature Review trial
    const id = await createXray(db, owner.id, PDF, "scan_0042.pdf");
    await runXray(db, id, stub);
    const x = (await getXray(db, owner.id, id))!;
    expect(x.status).toBe("ready");
    expect(x.title).toBe("Rainfall variability and farmer adaptation in Northern Ghana");
    expect(x.pages).toBe(2);
    expect(x.data!.meta.authors).toMatch(/Mensah/);
    const md = xrayMarkdown(x);
    expect(md).toContain("**Main claim:** Access to credit shapes who can adapt");
    expect(md).toContain("check: not found in the text");
  });

  it("refuses a non-PDF, records a failure plainly, and doesn't X-ray the same paper twice", async () => {
    await expect(createXray(db, owner.id, new TextEncoder().encode("hello"), "x.pdf")).rejects.toThrow(/isn't a PDF/);
    const id = await createXray(db, owner.id, PDF, "p.pdf", { kind: "listen", ref: "doc1" });
    expect(await createXray(db, owner.id, PDF, "p.pdf", { kind: "listen", ref: "doc1" })).toBe(id);
    await runXray(db, id, { ...stub, argument: async () => { throw new Error("boom"); } });
    const x = (await getXray(db, owner.id, id))!;
    expect(x.status).toBe("failed");
    expect(x.error).toMatch(/stopped unexpectedly/);
  });

  it("is closed once every reading tool's trial has ended", async () => {
    const past = new Date(Date.now() - 30 * 86400_000);
    for (const tool of ["lit", "find", "listen"]) await db.insert(schema.toolAccess).values({ userId: owner.id, tool, trialStartedAt: past });
    expect((await xrayAccess(db, owner)).ok).toBe(false);
  });
});
