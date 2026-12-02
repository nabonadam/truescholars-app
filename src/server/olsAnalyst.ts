/** The OLS analyst: each stage turns the user's decisions into engine commands, logs them as runs (so they
 * appear in the workspace and the do-file), and keeps the results for the next stage. */

import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { statRuns, statSessions } from "@/db/schema";
import {
  STAGES,
  STAGE_INFO,
  emptyState,
  engineSpec,
  hypotheses,
  label,
  methodsText,
  questionProblems,
  stageIndex,
  type Check,
  type OlsState,
  type OlsVar,
  type Level,
  type PrepItem,
  type ProfileItem,
  type Remedies,
  type Stage,
} from "@/lib/olsAnalyst";
import { StatsError, engine, getSession, type CommandResult, type Session } from "./stats";
import type { VarMeta } from "./statsAi";

type OlsOut = {
  results: CommandResult[];
  commands: string[];
  changed: boolean;
  payload: Record<string, unknown>;
  kept?: string[];
  dataset?: { nObs: number; nVars: number; variables: VarMeta[] };
  lastEstimation?: string | null;
};

async function load(db: DB, ownerId: string, sessionId: string) {
  const s = await getSession(db, ownerId, sessionId);
  if (!s) throw new StatsError("Session not found.");
  const [row] = await db.select({ ols: statSessions.ols }).from(statSessions).where(eq(statSessions.id, sessionId));
  return { session: s, state: (row?.ols as OlsState | null) ?? null };
}

async function store(db: DB, sessionId: string, state: OlsState) {
  await db.update(statSessions).set({ ols: state, updatedAt: new Date() }).where(eq(statSessions.id, sessionId));
}

export async function getOls(db: DB, ownerId: string, sessionId: string) {
  return load(db, ownerId, sessionId);
}

export async function startOls(db: DB, ownerId: string, sessionId: string, mode: "general" | "course" = "general") {
  const { state } = await load(db, ownerId, sessionId);
  if (state) return state;
  const fresh = { ...emptyState(), mode };
  await store(db, sessionId, fresh);
  return fresh;
}

/** Back to Phase A with nothing run (the runs stay in the workspace). */
export async function restartOls(db: DB, ownerId: string, sessionId: string) {
  const { state } = await load(db, ownerId, sessionId);
  const fresh = { ...emptyState(), mode: state?.mode ?? "general" };
  await store(db, sessionId, fresh);
  return fresh;
}

const must = (state: OlsState | null) => {
  if (!state) throw new StatsError("Start the OLS analyst first.");
  return state;
};

/** Dropping the results of every stage after `stage`: a changed decision makes them out of date. */
function invalidateAfter(state: OlsState, stage: Stage): OlsState {
  const i = stageIndex(stage);
  const results = { ...state.results };
  const approved = { ...state.approved };
  for (const s of STAGES.slice(i + 1)) {
    delete results[s];
    delete approved[s];
  }
  delete approved[stage];
  return { ...state, results, approved, stage: stageIndex(state.stage) > i ? stage : state.stage };
}

const VAR = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

/** Phase A decisions. Any change sends the analyst back to Phase A, so nothing later rests on an old choice. */
export async function saveQuestion(db: DB, ownerId: string, sessionId: string, patch: Partial<OlsState>): Promise<OlsState> {
  const { session, state: cur } = await load(db, ownerId, sessionId);
  const state = must(cur);
  if (stageIndex(state.stage) > stageIndex("inspect") && state.results.prepare) {
    throw new StatsError("The variables have already been prepared. Start over to change the question and variables.");
  }
  const names = new Set(session.variables.map((v) => v.name));
  const next: OlsState = { ...state };
  if (patch.question !== undefined) next.question = String(patch.question).slice(0, 600);
  if (patch.unit !== undefined) next.unit = String(patch.unit).slice(0, 60);
  if (patch.mode === "general" || patch.mode === "course") next.mode = patch.mode;
  if (patch.dv !== undefined) {
    if (patch.dv && !names.has(patch.dv)) throw new StatsError(`There is no variable called ${patch.dv}.`);
    next.dv = patch.dv;
  }
  if (patch.dvLevel !== undefined) next.dvLevel = patch.dvLevel;
  if (patch.vars !== undefined) {
    const vars = (patch.vars as OlsVar[]).slice(0, 15);
    for (const v of vars) if (!names.has(v.name)) throw new StatsError(`There is no variable called ${v.name}.`);
    next.vars = vars.map((v) => ({
      name: v.name,
      level: v.level,
      role: v.role === "focal" ? "focal" : "control",
      base: v.base ?? null,
      asContinuous: v.asContinuous ?? true,
      direction: v.direction ?? "two",
      ...(v.test ? { test: v.test } : {}),
    }));
  }
  if (patch.labels !== undefined) next.labels = Object.fromEntries(Object.entries(patch.labels).map(([k, v]) => [k, String(v).slice(0, 80)]).filter(([k]) => VAR.test(k)));
  if (patch.interaction !== undefined) next.interaction = patch.interaction && patch.interaction.x && patch.interaction.z ? { x: patch.interaction.x, z: patch.interaction.z } : null;
  if (patch.sampleIf !== undefined) next.sampleIf = String(patch.sampleIf).slice(0, 200);
  if (patch.weight !== undefined) {
    if (patch.weight && !names.has(patch.weight.var)) throw new StatsError(`There is no variable called ${patch.weight.var}.`);
    next.weight = patch.weight ? { var: patch.weight.var, kind: "pw" } : null;
  }
  if (patch.alpha !== undefined) next.alpha = Number(patch.alpha);
  if (patch.vifCut !== undefined) next.vifCut = Number(patch.vifCut) === 5 ? 5 : 10;
  await store(db, sessionId, invalidateAfter(next, "question"));
  return next;
}

/** Values, labels, missing-data codes and a suggested level for the chosen variables. Levels the user
 * hasn't set yet start at the suggestion, which they confirm or change. */
export async function profileVars(db: DB, ownerId: string, sessionId: string): Promise<OlsState> {
  const { session, state: cur } = await load(db, ownerId, sessionId);
  const state = must(cur);
  const names = [state.dv, ...state.vars.map((v) => v.name)].filter(Boolean);
  if (!names.length) throw new StatsError("Choose the outcome and predictors first.");
  const out = await engine<{ profile: ProfileItem[] }>("/ols", { datasetId: session.datasetId, history: session.history, action: "profile", names });
  const byName = new Map(out.profile.map((p) => [p.name, p]));
  const vars = state.vars.map((v) => {
    const p = byName.get(v.name);
    if (!p || v.level) return v;
    return { ...v, level: p.suggested === "constant" ? "interval" : p.suggested };
  });
  const labels = { ...state.labels };
  for (const p of out.profile) if (!labels[p.name]) labels[p.name] = readable(p.label || p.name);
  const dvP = byName.get(state.dv);
  const next = { ...state, profile: out.profile, vars, labels, dvLevel: state.dvLevel ?? (dvP && dvP.suggested !== "constant" ? dvP.suggested : undefined) };
  await store(db, sessionId, next);
  return next;
}

/** Survey labels like "PRE: SUMMARY: Party ID" become "Party ID"; the user edits them anyway. */
function readable(lab: string) {
  return lab.replace(/^(?:[A-Z]+:\s*)+/, "").replace(/^\d+\.\s*/, "").trim().slice(0, 80) || lab;
}

/** Ending a stage: the decision is logged (the log becomes the methods section) and the next stage opens. */
export async function approveStage(db: DB, ownerId: string, sessionId: string, stage: Stage, note?: string): Promise<OlsState> {
  const { state: cur } = await load(db, ownerId, sessionId);
  const state = must(cur);
  if (state.stage !== stage) throw new StatsError("That stage is not the current one.");
  if (stage === "question") {
    const problems = questionProblems(state);
    if (problems.length) throw new StatsError(problems[0]);
  } else if (stage !== "prepare" && !state.results[stage]) {
    throw new StatsError("Run this stage before approving it.");
  }
  const at = new Date().toISOString();
  const text = note?.trim() || defaultLog(state, stage);
  const nextStage = STAGES[Math.min(stageIndex(stage) + 1, STAGES.length - 1)];
  const next: OlsState = { ...state, approved: { ...state.approved, [stage]: at }, log: [...state.log, { stage, at, text }], stage: stage === "final" ? "final" : nextStage };
  await store(db, sessionId, next);
  return next;
}

function defaultLog(s: OlsState, stage: Stage) {
  switch (stage) {
    case "question":
      return `Question: ${s.question} Outcome: ${label(s, s.dv)}. Predictors: ${s.vars.map((v) => `${label(s, v.name)} (${v.level}${v.role === "focal" ? ", focal" : ""})`).join(", ")}.${s.interaction ? ` Interaction: ${label(s, s.interaction.x)} × ${label(s, s.interaction.z)}.` : ""} ${hypotheses(s).join(" ")} α = ${s.alpha}.`;
    case "inspect":
      return "Inspected the codebook of every model variable.";
    case "prepare":
      return s.results.prepare ? `Prepared variables: ${((s.results.prepare.payload.commands as string[]) ?? []).filter((c) => /^(recode|generate)/.test(c)).join("; ")}.` : "No variables needed preparing.";
    case "describe":
      return `Described the analytic sample (N = ${(s.results.describe?.payload.n as number | undefined)?.toLocaleString("en-US") ?? "?"}).`;
    case "screen":
      return `Bivariate tests: ${((s.results.screen?.payload.sentences as string[]) ?? []).join(" ")}`;
    case "models":
      return "Estimated the correlation matrix and the bivariate, main-effects" + (s.interaction ? " and interaction" : "") + " models." + (s.options?.beta ? " Standardized coefficients requested." : "") + (s.options?.nestedF ? " Nested F test of the controls requested." : "");
    case "diagnose":
      return `Diagnostics on the main-effects model. Remedies chosen: ${
        [
          s.remedies.robust && "robust standard errors",
          s.remedies.dropInfluential && "re-run without cases with Cook's D > 1",
          s.remedies.logDv && "log of the outcome",
          s.remedies.alpha01 && "α = .01",
          s.remedies.squares?.length && `squared term for ${s.remedies.squares.join(", ")}`,
          s.remedies.jointTest?.length && `joint test of ${s.remedies.jointTest.join(" and ")}`,
        ]
          .filter(Boolean)
          .join(", ") || "none"
      }.`;
    case "final":
      return "Approved the final model and write-up.";
  }
}

/** The commands a stage will run, shown to the user before anything runs. */
export async function previewStage(db: DB, ownerId: string, sessionId: string, stage: Stage, items?: PrepItem[]) {
  const { session, state: cur } = await load(db, ownerId, sessionId);
  const state = must(cur);
  if (stage === "inspect") return { commands: inspectCommands(state) };
  const out = await engine<{ commands: string[]; tests?: unknown[] }>("/ols", { datasetId: session.datasetId, history: session.history, action: "preview", stage, spec: engineSpec(state), items: items ?? [] });
  return out;
}

/** Phase B: dimensions, the codebook, then the raw distribution each level calls for (with missing values counted). */
const inspectCommands = (s: OlsState) => {
  const all = [{ name: s.dv, level: s.dvLevel ?? "interval" }, ...s.vars];
  const cats = all.filter((v) => v.level !== "interval" && !(v.level === "ordinal" && (s.profile?.find((p) => p.name === v.name)?.distinct ?? 0) > 12)).map((v) => v.name);
  const nums = all.filter((v) => !cats.includes(v.name)).map((v) => v.name);
  return ["describe, short", `codebook ${all.map((v) => v.name).join(" ")}`, ...cats.map((c) => `tabulate ${c}, missing`), ...(nums.length ? [`summarize ${nums.join(" ")}, detail`] : [])];
};

/** Runs a stage: the engine's commands are saved as a run (they show in the workspace and the do-file). */
export async function runStage(db: DB, ownerId: string, sessionId: string, stage: Stage, items?: PrepItem[]): Promise<OlsState> {
  const { session, state: cur } = await load(db, ownerId, sessionId);
  let state = must(cur);
  if (stageIndex(stage) > stageIndex(state.stage)) throw new StatsError("Finish the earlier stages first.");
  if (stage === "question") throw new StatsError("Nothing to run in this stage.");
  state = invalidateAfter(state, stage);
  const at = new Date().toISOString();
  const title = `OLS analyst · ${STAGE_INFO[stage].letter}. ${STAGE_INFO[stage].title}`;

  if (stage === "inspect") {
    const commands = inspectCommands(state);
    const out = await engine<{ results: CommandResult[] }>("/run", { datasetId: session.datasetId, history: session.history, commands });
    const ok = out.results.every((r) => r.ok);
    const [run] = await db.insert(statRuns).values({ sessionId, input: title, mode: "STATA", commands, status: ok ? "DONE" : "ERROR", results: out.results }).returning({ id: statRuns.id });
    if (!ok) throw new StatsError(out.results.find((r) => !r.ok)?.error ?? "The codebook could not be shown.");
    const next = { ...state, results: { ...state.results, inspect: { runId: run.id, at, payload: { commands } } } };
    await store(db, sessionId, next);
    return next;
  }

  const diagnostics = stage === "final" ? (state.results.diagnose?.payload as unknown) : undefined;
  let out: OlsOut;
  try {
    out = await engine<OlsOut>("/ols", { datasetId: session.datasetId, history: session.history, action: stage, spec: engineSpec(state, diagnostics), items: items ?? [] });
  } catch (err) {
    await store(db, sessionId, state);
    throw err;
  }
  const ok = out.results.every((r) => r.ok);
  const [run] = await db
    .insert(statRuns)
    .values({ sessionId, input: title, mode: "STATA", commands: out.commands, status: ok ? "DONE" : "ERROR", results: out.results })
    .returning({ id: statRuns.id });
  await applyData(db, session, out);
  if (!ok) {
    await store(db, sessionId, state);
    const bad = out.results.find((r) => !r.ok);
    throw new StatsError(`${bad?.command}: ${bad?.error ?? "failed"}`);
  }
  const payload: Record<string, unknown> = { ...out.payload, commands: out.commands };
  let next: OlsState = { ...state, results: { ...state.results, [stage]: { runId: run.id, at, payload } } };
  if (stage === "prepare") next = renamePrepared(next, items ?? []);
  if (stage === "diagnose") {
    const sug = (out.payload.suggested as Remedies | undefined) ?? { robust: false, dropInfluential: false };
    next = { ...next, remedies: sug };
  }
  await store(db, sessionId, next);
  return next;
}

/** The model now uses the prepared copies (the originals stay untouched), and new variables enter where the
 * user said: in place of a model variable, as a new predictor, or as the outcome. */
function renamePrepared(s: OlsState, items: PrepItem[]): OlsState {
  let dv = s.dv;
  let dvSource = s.dvSource;
  let dvLog = s.dvLog;
  const labels = { ...s.labels };
  let vars = s.vars.map((v) => ({ ...v }));
  let interaction = s.interaction ? { ...s.interaction } : null;
  const kindOf = (it: PrepItem) => it.kind ?? (it.dummy ? "dummy" : "missing");
  const target = (it: PrepItem) => (kindOf(it) === "dummy" ? it.dummy?.newName : kindOf(it) === "missing" ? it.newName || `${it.name}_r` : it.newName);
  const swap = (from: string, to: string, patch: Partial<OlsVar> = {}) => {
    if (from === dv) {
      dvSource = dvSource ?? dv;
      dv = to;
    }
    vars = vars.map((v) => (v.name === from ? { ...v, source: v.source ?? v.name, name: to, ...patch } : v));
    if (interaction) interaction = { x: interaction.x === from ? to : interaction.x, z: interaction.z === from ? to : interaction.z };
  };
  const via = new Map<string, string>(); // the engine builds later steps on the copy with missing codes removed
  const cur = (n: string) => via.get(n) ?? n;
  const order: Record<string, number> = { missing: 0, range: 0, dummy: 1, recode: 1, reverse: 1, log: 1, rescale: 1, compute: 2, construct: 2, index: 3 };
  for (const it0 of [...items].sort((a, b) => (order[kindOf(a)] ?? 1) - (order[kindOf(b)] ?? 1))) {
    const it = { ...it0, name: it0.name ? cur(it0.name) : it0.name };
    const to = target(it0);
    if (!to) continue;
    if (kindOf(it0) === "missing") via.set(it0.name, to);
    if (it.label) labels[to] = it.label;
    else if (it.name && !labels[to]) labels[to] = (kindOf(it) === "log" ? "Log of " : "") + (labels[it.name] || it.name) + (kindOf(it) === "reverse" ? " (reversed)" : "");
    const k = kindOf(it);
    const use = it.use;
    if (k === "missing" || k === "range" || k === "rescale" || k === "reverse") {
      if (!use || use.as === "replace") swap(it.name, to);
      continue;
    }
    if (k === "log") {
      if (!use || use.as === "replace") {
        if (it.name === dv) dvLog = true;
        swap(it.name, to, { level: "interval", logged: true });
      }
      continue;
    }
    if (k === "dummy") {
      if (!use || use.as === "replace") swap(it.name, to, { level: "binary", base: 0 });
      continue;
    }
    if (k === "recode" && (!use || use.as === "replace")) {
      swap(it.name, to, { ...(use?.level ? { level: use.level } : {}), base: use?.base ?? null });
      continue;
    }
    // index, compute, construct (and a recode kept beside the original): placed where the user chose
    if (!use || use.as === "none") continue;
    const lvl: Level = use.level ?? (k === "construct" ? "ordinal" : "interval");
    if (use.as === "outcome") {
      dvSource = dv;
      dv = to;
      vars = vars.filter((v) => v.name !== to);
    } else if (use.as === "replace" && use.replaces) {
      swap(use.replaces, to, { level: lvl, base: use.base ?? null });
    } else if ((use.as === "focal" || use.as === "control") && !vars.some((v) => v.name === to)) {
      vars.push({ name: to, level: lvl, role: use.as, base: use.base ?? null, asContinuous: true, direction: "two" });
    }
  }
  return { ...s, dv, dvSource, dvLog, vars, labels, interaction };
}

async function applyData(db: DB, session: Session, out: OlsOut) {
  const memory = out.lastEstimation ? { lastEstimation: out.lastEstimation } : {};
  if (out.changed && out.dataset && out.kept?.length) {
    await db
      .update(statSessions)
      .set({ history: [...session.history, ...out.kept], nObs: out.dataset.nObs, nVars: out.dataset.nVars, variables: out.dataset.variables, ...memory })
      .where(eq(statSessions.id, session.id));
  } else if (out.lastEstimation) {
    await db.update(statSessions).set(memory).where(eq(statSessions.id, session.id));
  }
}

/** Phase E: the user may pick another test for a predictor than the one its level calls for (logged as their choice). */
export async function setTests(db: DB, ownerId: string, sessionId: string, tests: Record<string, "ttest" | "anova" | "pwcorr" | null>): Promise<OlsState> {
  const { state: cur } = await load(db, ownerId, sessionId);
  const state = must(cur);
  if (stageIndex(state.stage) < stageIndex("screen")) throw new StatsError("Finish the earlier stages first.");
  const vars = state.vars.map((v) => {
    const t = tests[v.name];
    if (t === undefined) return v;
    const { test: _old, ...rest } = v;
    return t ? { ...rest, test: t } : rest;
  });
  const next = invalidateAfter({ ...state, vars }, "screen");
  const { screen: _stale, ...results } = next.results;
  next.results = results;
  await store(db, sessionId, next);
  return next;
}

/** Phase F options the course uses only on request: standardized coefficients and a nested F test of the controls. */
export async function setOptions(db: DB, ownerId: string, sessionId: string, options: { beta?: boolean; nestedF?: boolean }): Promise<OlsState> {
  const { state: cur } = await load(db, ownerId, sessionId);
  const state = must(cur);
  if (stageIndex(state.stage) < stageIndex("models")) throw new StatsError("Finish the earlier stages first.");
  const next = invalidateAfter({ ...state, options: { beta: !!options.beta, nestedF: !!options.nestedF } }, "models");
  const { models: _stale, ...results } = next.results;
  next.results = results;
  await store(db, sessionId, next);
  return next;
}

/** Phase G decisions: which remedies go into the final model. */
export async function setRemedies(db: DB, ownerId: string, sessionId: string, remedies: Remedies): Promise<OlsState> {
  const { state: cur } = await load(db, ownerId, sessionId);
  const state = must(cur);
  if (!state.results.diagnose) throw new StatsError("Run the diagnostics first.");
  const names = new Set(state.vars.map((v) => v.name));
  const clean: Remedies = {
    robust: !!remedies.robust,
    dropInfluential: !!remedies.dropInfluential,
    logDv: !!remedies.logDv && !state.dvLog,
    alpha01: !!remedies.alpha01,
    squares: (remedies.squares ?? []).filter((n) => names.has(n)).slice(0, 5),
    jointTest: (remedies.jointTest ?? []).filter((n) => names.has(n)).slice(0, 6),
  };
  const next = invalidateAfter({ ...state, remedies: clean }, "diagnose");
  next.results = { ...next.results, diagnose: state.results.diagnose };
  await store(db, sessionId, next);
  return next;
}

/** The user's edits to the generated write-up (the numbers come from the tables; the words are theirs to adjust). */
export async function saveTexts(db: DB, ownerId: string, sessionId: string, texts: OlsState["texts"]): Promise<OlsState> {
  const { state: cur } = await load(db, ownerId, sessionId);
  const state = must(cur);
  const clean = (t?: string) => (t === undefined ? undefined : String(t).slice(0, 6000));
  const next = { ...state, texts: { results: texts?.results?.map((t) => String(t).slice(0, 2000)).slice(0, 40), diagnostics: clean(texts?.diagnostics), lay: clean(texts?.lay), methods: clean(texts?.methods) } };
  await store(db, sessionId, next);
  return next;
}

/** The write-up as a Word document: methods, the three tables, results, diagnostics (with the graphs) and the lay summary. */
export async function reportDocx(db: DB, ownerId: string, sessionId: string) {
  const { session, state: cur } = await load(db, ownerId, sessionId);
  const s = must(cur);
  const fin = s.results.final?.payload;
  if (!fin) throw new StatsError("Run the final model first.");
  const t1 = s.results.describe?.payload.table1;
  const t2 = s.results.models?.payload.table2;
  const t3 = fin.table3;
  const interp = fin.interpretation as { fit: string; terms: { text: string; significant: boolean }[] };
  const resultsText = s.texts?.results ?? [interp.fit, ...interp.terms.filter((t) => t.significant).map((t) => t.text)];
  const nonsig = interp.terms.filter((t) => !t.significant).map((t) => t.text);
  const diagRunId = s.results.diagnose?.runId;
  let images: { title: string; png: string }[] = [];
  if (diagRunId) {
    const [r] = await db.select({ results: statRuns.results }).from(statRuns).where(eq(statRuns.id, diagRunId));
    images = ((r?.results as CommandResult[] | null) ?? []).flatMap((x) => x.images ?? []).map((i) => ({ title: i.title, png: i.png }));
  }
  const checks = (s.results.diagnose?.payload.checks as Check[] | undefined) ?? [];
  const sections = [
    { heading: "Research question", paragraphs: [s.question, ...hypotheses(s)] },
    { heading: "Data and methods", paragraphs: [s.texts?.methods ?? methodsText(s, s.results.describe?.payload.n as number | undefined)] },
    { heading: "Descriptive statistics", tables: t1 ? [t1] : [] },
    { heading: "Correlations", tables: t2 ? [t2] : [] },
    { heading: "Building the model", paragraphs: (s.results.models?.payload.sentences as string[] | undefined) ?? [], tables: s.results.models?.payload.betaTable ? [s.results.models.payload.betaTable] : [] },
    {
      heading: "Regression results",
      paragraphs: [...resultsText, ...(nonsig.length ? [nonsig.join(" ")] : []), ...((fin.joint as { sentence?: string } | undefined)?.sentence ? [(fin.joint as { sentence: string }).sentence] : [])],
      tables: [t3],
    },
    ...(fin.sensitivity ? [{ heading: "Influential cases", paragraphs: [(fin.sensitivity as { sentence: string }).sentence], tables: [(fin.sensitivity as { table: unknown }).table] }] : []),
    { heading: "Regression diagnostics", paragraphs: [s.texts?.diagnostics ?? (fin.diagnosticsText as string) ?? "", ...checks.map((c) => `${c.title}: ${c.finding}`)], images },
    { heading: "In plain words", paragraphs: [s.texts?.lay ?? (fin.lay as string)] },
    { heading: "Questions you may be asked", paragraphs: ((fin.defense as { q: string; a: string }[] | undefined) ?? []).map((d) => `${d.q} ${d.a}`) },
  ];
  const bytes = await engine<ArrayBuffer>("/report/docx", { title: `${session.title}: OLS regression`, sections }, true);
  return { bytes, name: `${session.title.replace(/[^\w\- ]+/g, "").trim() || "ols"}_OLS_report.docx` };
}

/**
 * The analyst's own do-file, in the course template: header comments, setup, one commented block per stage
 * (only the commands that ran), log close and exit. Runs as is in Stata on the original data file.
 */
export async function olsDoFile(db: DB, ownerId: string, sessionId: string) {
  const { session, state: cur } = await load(db, ownerId, sessionId);
  const s = must(cur);
  const stem = session.fileName.replace(/\.[^.]+$/, "").replace(/"/g, "");
  const dta = /\.dta$/i.test(session.fileName) ? session.fileName.replace(/"/g, "") : `${stem}_original.dta`;
  const lines = [
    `*${s.question || session.title}`,
    `*OLS regression: ${label(s, s.dv)}`,
    "*[Author]",
    `*${new Date().toISOString().slice(0, 10)}`,
    "*Made with The True Scholars OLS analyst. Put the data file in the folder below, then run.",
    ...(/\.dta$/i.test(session.fileName) ? [] : [`*First download "Original data (.dta)" from the Export menu and save it as ${dta}.`]),
    "",
    "clear all",
    'cd "[folder]"',
    `log using "${stem.replace(/[^\w-]+/g, "_")}_ols.log", replace text`,
    `use "${dta}"`,
    "",
  ];
  // data changes made outside the analyst (in the workspace) come first, so the analyst's commands find their variables
  const analystRuns = new Set(Object.values(s.results).map((r) => r!.runId));
  const runs = await db.select({ id: statRuns.id, results: statRuns.results, input: statRuns.input, createdAt: statRuns.createdAt }).from(statRuns).where(eq(statRuns.sessionId, sessionId));
  const firstAnalyst = Math.min(...runs.filter((r) => analystRuns.has(r.id)).map((r) => r.createdAt.getTime()), Date.now());
  const before = runs
    .filter((r) => !analystRuns.has(r.id) && r.createdAt.getTime() < firstAnalyst)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .flatMap((r) => ((r.results as CommandResult[] | null) ?? []).filter((x) => x.ok && x.changesData).map((x) => x.command));
  if (before.length) lines.push("*--- Data changes made before the analysis ---", ...before, "");
  for (const st of STAGES) {
    const res = s.results[st];
    if (!res) continue;
    const run = runs.find((r) => r.id === res.runId);
    const ok = ((run?.results as CommandResult[] | null) ?? []).filter((x) => x.ok).map((x) => x.command);
    if (!ok.length) continue;
    const tag = st === "diagnose" ? " (main-effects model, no ##)" : st === "final" ? " (with the remedies)" : "";
    lines.push(`*--- ${STAGE_INFO[st].letter}. ${STAGE_INFO[st].title}${tag} ---`, ...ok, "");
  }
  lines.push("log close", "exit", "");
  return { text: lines.join("\n"), name: `${stem.replace(/[^\w-]+/g, "_") || "analysis"}_ols.do` };
}
