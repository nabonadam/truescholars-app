import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { emptyState, engineSpec, hypotheses, methodsText, olsAllowed, questionProblems, type OlsState } from "@/lib/olsAnalyst";

const calls: { route: string; body: Record<string, unknown> }[] = [];
const PROFILE = [
  { name: "warmth", label: "Feeling thermometer", numeric: true, nonmissing: 10, distinct: 90, values: [], missingCodes: [{ value: -9, label: "Refused", n: 3 }], suggested: "interval", reason: "", labelSet: null },
  { name: "party", label: "PRE: SUMMARY: Party ID", numeric: true, nonmissing: 10, distinct: 7, values: [], missingCodes: [], suggested: "ordinal", reason: "", labelSet: null },
  { name: "female", label: "", numeric: true, nonmissing: 10, distinct: 2, values: [{ value: 0, label: "Men", n: 5, missingCode: false }, { value: 1, label: "Women", n: 5, missingCode: false }], missingCodes: [], suggested: "binary", reason: "", labelSet: null },
];
const stats = vi.hoisted(() => ({
  engine: vi.fn(async (route: string, body: Record<string, unknown>) => {
    calls.push({ route, body });
    if (route === "/run") return { results: (body.commands as string[]).map((c) => ({ command: c, ok: true, log: "ok" })), changed: false };
    if (body.action === "profile") return { profile: PROFILE };
    if (body.action === "preview") return { commands: ["regress warmth party female"] };
    const stage = body.action as string;
    const commands = stage === "prepare" ? ["recode warmth (-9=.), gen(warmth_r)", 'label variable warmth_r "Warmth"', "summarize warmth warmth_r"] : [`* ${stage}`];
    const payload: Record<string, unknown> =
      stage === "describe" ? { table1: { title: "Table 1. Descriptive Statistics", columns: [], rows: [], note: "", groups: [] }, n: 9 } :
      stage === "diagnose" ? { checks: [], suggested: { robust: true, dropInfluential: false } } :
      stage === "final" ? { table3: { title: "Table 3", columns: [], rows: [], note: "", groups: [] }, interpretation: { fit: "fit", terms: [] }, lay: "lay", diagnosticsText: "diag" } : {};
    return {
      results: commands.map((c) => ({ command: c, ok: true, log: "" })),
      commands,
      changed: stage === "prepare" || stage === "describe",
      kept: stage === "prepare" ? commands.slice(0, 2) : stage === "describe" ? ["regress warmth_r party female", "generate analytic = e(sample)"] : undefined,
      dataset: { nObs: 10, nVars: 6, variables: [] },
      payload,
    };
  }),
}));
vi.mock("@/server/stats", async (orig) => ({ ...(await orig<typeof import("@/server/stats")>()), engine: stats.engine }));

const O = await import("@/server/olsAnalyst");

let db: DB;
let owner: string;
let sessionId: string;
const vars = ["warmth", "party", "female", "wt"].map((name) => ({ name, label: "", type: "float", kind: "continuous", nonmissing: 10, missing: 0, unique: 5 }));

beforeEach(async () => {
  vi.clearAllMocks();
  calls.length = 0;
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "kofi@example.com", name: "Kofi" }).returning();
  owner = u.id;
  const [ds] = await d.insert(schema.statDatasets).values({ ownerId: owner, name: "nes", fileName: "nes.dta", size: 10, data: Buffer.from("x") }).returning();
  const [s] = await d.insert(schema.statSessions).values({ ownerId: owner, datasetId: ds.id, title: "nes", nObs: 10, nVars: 4, variables: vars }).returning();
  sessionId = s.id;
});

const question = { question: "Does party identification affect warmth toward immigrants?", dv: "warmth", vars: [{ name: "party", level: undefined as never, role: "focal" as const }, { name: "female", level: undefined as never, role: "control" as const }] };

describe("the rules", () => {
  it("only interval outcomes (or long ordinal scales) go to OLS", () => {
    expect(olsAllowed("interval").ok).toBe(true);
    expect(olsAllowed("ordinal", 7).ok).toBe(true);
    expect(olsAllowed("ordinal", 4).ok).toBe(false);
    expect(olsAllowed("binary").why).toMatch(/logistic/);
  });

  it("names every missing decision before Phase A can be approved", () => {
    const s: OlsState = { ...emptyState(), question: "Does X affect Y in this sample?", dv: "y", dvLevel: "interval", vars: [{ name: "g", level: "nominal", role: "focal" }], profile: [{ ...PROFILE[0], name: "y" }] as never };
    expect(questionProblems(s)).toContain("Choose the reference group for g.");
    expect(questionProblems({ ...s, vars: [{ name: "g", level: "nominal", role: "focal", base: 1 }] })).toEqual([]);
    expect(questionProblems({ ...s, dvLevel: "binary" })[0]).toMatch(/logistic/);
    expect(questionProblems({ ...s, vars: [{ name: "g", level: "nominal", role: "focal", base: 1 }], sampleIf: "x; drop _all" })[0]).toMatch(/sample condition/);
  });

  it("hypotheses and methods come from the decisions", () => {
    const s: OlsState = { ...emptyState(), dv: "y", labels: { y: "Warmth", x: "Party" }, vars: [{ name: "x", level: "interval", role: "focal", direction: "negative" }], interaction: null, remedies: { robust: true, dropInfluential: false } };
    expect(hypotheses(s)[0]).toBe("H0: Party is not related to Warmth. Ha: Party is negatively related to Warmth.");
    expect(methodsText(s, 5485)).toMatch(/N = 5,485/);
    expect(methodsText(s)).toMatch(/robust \(Huber–White\) standard errors/);
    expect(engineSpec(s).vars[0]).toMatchObject({ name: "x", asContinuous: true });
  });
});

describe("the stages", () => {
  it("moves only when the user approves, logs each decision, and uses the prepared copies", async () => {
    await O.startOls(db, owner, sessionId, "course");
    await O.saveQuestion(db, owner, sessionId, question);
    let s: OlsState = await O.profileVars(db, owner, sessionId);
    expect(s.vars.map((v) => v.level)).toEqual(["ordinal", "binary"]); // the suggestion, shown for the user to confirm
    expect(s.labels.party).toBe("Party ID");
    await expect(O.approveStage(db, owner, sessionId, "question")).rejects.toThrow(/reference group for female/);
    await O.saveQuestion(db, owner, sessionId, { vars: [{ ...s.vars[0] }, { ...s.vars[1], base: 0 }] });
    s = await O.approveStage(db, owner, sessionId, "question");
    expect(s.stage).toBe("inspect");
    expect(s.log[0].text).toMatch(/^Question: Does party/);

    await expect(O.runStage(db, owner, sessionId, "describe")).rejects.toThrow(/earlier stages/);
    await expect(O.approveStage(db, owner, sessionId, "inspect")).rejects.toThrow(/Run this stage/);
    await O.runStage(db, owner, sessionId, "inspect");
    await O.approveStage(db, owner, sessionId, "inspect");

    s = await O.runStage(db, owner, sessionId, "prepare", [{ name: "warmth", missing: [-9], newName: "warmth_r", label: "Warmth" }]);
    expect(s.dv).toBe("warmth_r");
    expect(s.dvSource).toBe("warmth");
    const [row] = await db.select().from(schema.statSessions).where(eq(schema.statSessions.id, sessionId));
    expect(row.history).toEqual(["recode warmth (-9=.), gen(warmth_r)", 'label variable warmth_r "Warmth"']);
    const runs = await db.select().from(schema.statRuns).where(eq(schema.statRuns.sessionId, sessionId));
    expect(runs.map((r) => r.input)).toContain("OLS analyst · C. Prepare variables");
    await expect(O.saveQuestion(db, owner, sessionId, { question: "changed" })).rejects.toThrow(/Start over/);
    await O.approveStage(db, owner, sessionId, "prepare");

    s = await O.runStage(db, owner, sessionId, "describe");
    const spec = calls.at(-1)!.body.spec as { dv: string; mode: string };
    expect(spec.dv).toBe("warmth_r");
    expect(spec.mode).toBe("course");
    await O.approveStage(db, owner, sessionId, "describe");
    for (const st of ["screen", "models"] as const) {
      await O.runStage(db, owner, sessionId, st);
      await O.approveStage(db, owner, sessionId, st);
    }
    s = await O.runStage(db, owner, sessionId, "diagnose");
    expect(s.remedies).toEqual({ robust: true, dropInfluential: false }); // suggested, for the user to confirm
    s = await O.setRemedies(db, owner, sessionId, { robust: false, dropInfluential: false });
    expect(s.results.diagnose).toBeTruthy();
    await O.approveStage(db, owner, sessionId, "diagnose");
    s = await O.runStage(db, owner, sessionId, "final");
    expect((calls.at(-1)!.body.spec as { remedies: unknown }).remedies).toMatchObject({ robust: false, dropInfluential: false, logDv: false });
    expect((calls.at(-1)!.body.spec as { diagnostics: unknown }).diagnostics).toBeTruthy();

    // re-running an earlier stage makes the later results out of date
    s = await O.runStage(db, owner, sessionId, "describe");
    expect(s.stage).toBe("describe");
    expect(s.results.final).toBeUndefined();
    expect(s.approved.screen).toBeUndefined();
  });

  it("puts prepared variables where the user said", async () => {
    await O.startOls(db, owner, sessionId, "general");
    await O.saveQuestion(db, owner, sessionId, question);
    let s: OlsState = await O.profileVars(db, owner, sessionId);
    await O.saveQuestion(db, owner, sessionId, { vars: [{ ...s.vars[0] }, { ...s.vars[1], base: 0 }], interaction: { x: "party", z: "female" } });
    await O.approveStage(db, owner, sessionId, "question");
    await O.runStage(db, owner, sessionId, "inspect");
    await O.approveStage(db, owner, sessionId, "inspect");
    s = await O.runStage(db, owner, sessionId, "prepare", [
      { kind: "log", name: "warmth", newName: "ln_warmth" },
      { kind: "missing", name: "warmth", missing: [-9], newName: "warmth_r" },
      { kind: "index", name: "", items: [{ name: "party" }, { name: "wt" }], newName: "idx", label: "Index", use: { as: "control", level: "interval" } },
      { kind: "recode", name: "party", groups: [{ values: [1, 2, 3], to: 1, label: "Dem" }, { values: [5, 6, 7], to: 2, label: "Rep" }], newName: "party2", use: { as: "replace", level: "nominal", base: 1 } },
    ]);
    expect(s.dv).toBe("ln_warmth");
    expect(s.dvLog).toBe(true);
    expect(s.vars.map((v) => v.name)).toEqual(["party2", "female", "idx"]);
    expect(s.vars[0]).toMatchObject({ level: "nominal", base: 1, source: "party" });
    expect(s.interaction).toEqual({ x: "party2", z: "female" });
    expect(s.labels.idx).toBe("Index");
  });
});