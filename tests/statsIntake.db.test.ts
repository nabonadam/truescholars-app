import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { cleanPatch, planRequest, planSteps, reachable, stepProblem, studyBrief, type Intake } from "@/lib/statsIntake";
import { docxText, extractText, xlsxText } from "@/server/docText";

const ai = vi.hoisted(() => ({
  translate: vi.fn(async () => ({ commands: ["* Step 1: Describe the sample", "tabstat age, stats(n mean sd)", "* Step 2: Main model", "logit migrate stress"], explanation: "A logistic model of intention to migrate." })),
  readStudyDocs: vi.fn(async () => ({ summary: ["All 4 variables match questions in your questionnaire."], suggestion: { outcome: ["migrate"], predictors: ["stress"], controls: ["age", "nonexistent"] } })),
  transcribeDocument: vi.fn(async () => "Q1. How old are you?"),
}));
vi.mock("@/server/statsAi", async (orig) => ({ ...(await orig<typeof import("@/server/statsAi")>()), ...ai }));

const { addDocument, draftPlan, intakeSummary, listDocs, planFor, removeDocument, saveIntake } = await import("@/server/statsIntake");
const { getSession, studyContext } = await import("@/server/stats");

let db: DB;
let owner: string;
let sessionId: string;
const vars = ["age", "sex", "stress", "migrate"].map((name) => ({ name, label: name === "migrate" ? "Intends to migrate" : "", type: "float", kind: "continuous", nonmissing: 10, missing: 0, unique: 5 }));

beforeEach(async () => {
  vi.clearAllMocks();
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "ama@example.com", name: "Ama Mensah" }).returning();
  owner = u.id;
  const [ds] = await d.insert(schema.statDatasets).values({ ownerId: owner, name: "survey", fileName: "survey.sav", size: 10, data: Buffer.from("x") }).returning();
  const [s] = await d.insert(schema.statSessions).values({ ownerId: owner, datasetId: ds.id, title: "survey", nObs: 10, nVars: 4, variables: vars, intake: { status: "open", step: 0 } }).returning();
  sessionId = s.id;
});

const intakeOf = async () => (await getSession(db, owner, sessionId))!.intake!;

describe("intake rules", () => {
  it("primary data needs the questionnaire; secondary data needs only the source name", () => {
    const base: Intake = { status: "open", step: 2, purpose: "thesis", source: "primary" };
    expect(stepProblem(base, 2, [])).toMatch(/questionnaire/);
    expect(stepProblem(base, 2, [{ kind: "INSTRUMENT" }])).toBeNull();
    const sec: Intake = { ...base, source: "secondary" };
    expect(stepProblem(sec, 2, [])).toMatch(/where the data comes from/);
    expect(stepProblem({ ...sec, sourceName: "DHS 2022" }, 2, [])).toBeNull(); // the codebook is recommended, not required
    expect(reachable(base, [])).toBe(2);
    expect(reachable({ ...sec, sourceName: "DHS", researchQuestion: "Why?" }, [])).toBe(4);
  });

  it("the describe-it option needs a real description", () => {
    const i: Intake = { status: "open", step: 3, mode: "describe", description: "too short" };
    expect(stepProblem(i, 3, [])).toMatch(/Describe/);
    expect(stepProblem({ ...i, description: "I want to know whether stress makes farmers want to move away" }, 3, [])).toBeNull();
    expect(planRequest({ ...i, description: "  I want to know   whether stress matters  " })).toBe("I want to know whether stress matters");
  });

  it("keeps only known keys and real variable names", () => {
    const p = cleanPatch({ purpose: "thesis", source: "tertiary", outcome: ["migrate", "made_up", "migrate"], step: 9, status: "done", planRunId: "x" }, ["migrate"]);
    expect(p).toEqual({ purpose: "thesis", outcome: ["migrate"] });
  });

  it("builds the planner's brief and reads plan steps", () => {
    const brief = studyBrief({ status: "open", step: 4, purpose: "thesis", source: "primary", collected: "Keta, 2026", researchQuestion: "Does stress predict migration?", outcome: ["migrate"], predictors: ["stress"] });
    expect(brief).toContain("Purpose: Analysis for a thesis");
    expect(brief).toContain("primary, collected by the researcher (Keta, 2026)");
    expect(brief).toContain("Outcome: migrate");
    expect(studyBrief({ status: "sample", step: 0 })).toBe("");
    expect(planSteps(["* Step 1: Prepare the data", "recode q4 (1=5)", "* Step 2. Describe"])).toEqual(["Prepare the data", "Describe"]);
  });
});

describe("document text", () => {
  it("reads Word paragraphs and table cells", () => {
    const xml = `<w:document><w:body><w:p><w:r><w:t>Q1. How old are you?</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Strongly agree &amp; more</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`;
    const text = docxText(zipSync({ "word/document.xml": strToU8(xml) }));
    expect(text).toContain("Q1. How old are you?");
    expect(text).toContain("Strongly agree & more");
  });

  it("reads Excel codebooks with shared strings", () => {
    const shared = `<sst><si><t>variable</t></si><si><t>label</t></si><si><t>v012</t></si><si><t>Age of respondent</t></si></sst>`;
    const sheet = `<worksheet><sheetData><row r="1"><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row r="2"><c t="s"><v>2</v></c><c t="s"><v>3</v></c></row></sheetData></worksheet>`;
    expect(xlsxText(zipSync({ "xl/sharedStrings.xml": strToU8(shared), "xl/worksheets/sheet1.xml": strToU8(sheet) }))).toBe("variable | label\nv012 | Age of respondent");
  });

  it("treats a photo as having no text (the AI transcribes it)", async () => {
    expect(await extractText("page1.jpg", new Uint8Array([1, 2]), async () => ({ pages: [] }))).toBeNull();
    expect(await extractText("scan.pdf", new Uint8Array([1]), async () => ({ pages: ["", " "] }))).toBeNull();
  });
});

describe("intake funnel", () => {
  it("can't skip ahead past a missing questionnaire, then suggests variables from it", async () => {
    await saveIntake(db, owner, sessionId, { purpose: "thesis", step: 1 });
    await saveIntake(db, owner, sessionId, { source: "primary", step: 2 });
    await expect(saveIntake(db, owner, sessionId, { step: 3 })).rejects.toThrow(/questionnaire/);

    await addDocument(db, owner, sessionId, "INSTRUMENT", { name: "questionnaire.txt", bytes: strToU8("Q1. Age\nQ2. Do you intend to migrate? 1=Yes 0=No") });
    const docs = await listDocs(db, sessionId);
    expect(docs).toMatchObject([{ kind: "INSTRUMENT", fileName: "questionnaire.txt", readable: true }]);
    const i = await intakeOf();
    expect(i.findings?.summary[0]).toMatch(/match/);
    expect(i).toMatchObject({ outcome: ["migrate"], predictors: ["stress"], controls: ["age"] }); // made-up names dropped
    await saveIntake(db, owner, sessionId, { step: 3 });
    expect((await intakeOf()).step).toBe(3);
  });

  it("photos are transcribed by the AI and only certain files are accepted", async () => {
    await addDocument(db, owner, sessionId, "INSTRUMENT", { name: "page1.jpg", bytes: new Uint8Array([255, 216, 255]) });
    expect(ai.transcribeDocument).toHaveBeenCalledOnce();
    expect((await listDocs(db, sessionId))[0].readable).toBe(true);
    await expect(addDocument(db, owner, sessionId, "INSTRUMENT", { name: "old.doc", bytes: new Uint8Array([1]) })).rejects.toThrow(/\.docx or PDF/);
    const [doc] = await listDocs(db, sessionId);
    await removeDocument(db, owner, sessionId, doc.id);
    expect(await listDocs(db, sessionId)).toEqual([]);
  });

  it("drafts a plan from the answers with the study in mind, and a changed answer makes it out of date", async () => {
    await saveIntake(db, owner, sessionId, { purpose: "thesis", source: "secondary", sourceName: "DHS 2022", researchQuestion: "Does stress predict migration?", outcome: ["migrate"], predictors: ["stress"], step: 4 });
    await addDocument(db, owner, sessionId, "CODEBOOK", { name: "codebook.csv", bytes: strToU8("migrate,Intends to migrate") });
    const runId = await draftPlan(db, owner, sessionId);
    const plan = await planFor(db, sessionId, runId);
    expect(plan).toMatchObject({ status: "PLAN", mode: "ENGLISH" });
    expect(planSteps(plan!.commands)).toEqual(["Describe the sample", "Main model"]);
    const [request, ctx, opts] = ai.translate.mock.calls[0] as unknown as [string, { study: string }, { full: boolean }];
    expect(request).toContain("Does stress predict migration?");
    expect(opts.full).toBe(true);
    expect(ctx.study).toContain("Data: secondary, from DHS 2022");
    expect(ctx.study).toContain("Codebook (codebook.csv)");

    // going back without changing anything keeps the plan
    await saveIntake(db, owner, sessionId, { step: 3, researchQuestion: "Does stress predict migration?" });
    expect((await intakeOf()).planRunId).toBe(runId);
    // a changed answer cancels it
    await saveIntake(db, owner, sessionId, { researchQuestion: "Does crop loss predict migration?" });
    expect((await intakeOf()).planRunId).toBeUndefined();
    expect((await planFor(db, sessionId, runId))?.status).toBe("CANCELLED");
  });

  it("every later request in the session carries the study context", async () => {
    await saveIntake(db, owner, sessionId, { purpose: "paper", source: "secondary", sourceName: "GLSS 7" });
    const s = (await getSession(db, owner, sessionId))!;
    expect(await studyContext(db, s)).toContain("GLSS 7");
  });

  it("finished or sample sessions can't be changed through the funnel, and the admin summary counts them", async () => {
    await saveIntake(db, owner, sessionId, { purpose: "organisation", source: "primary", step: 1 });
    expect(await intakeSummary(db)).toMatchObject({ started: 1, finished: 0, purpose: [["organisation", 1]], source: [["primary", 1]] });
    await db.update(schema.statSessions).set({ intake: { status: "sample", step: 0 } }).where(eq(schema.statSessions.id, sessionId));
    await expect(saveIntake(db, owner, sessionId, { purpose: "thesis" })).rejects.toThrow(/already set up/);
    expect((await intakeSummary(db)).started).toBe(0);
  });
});
