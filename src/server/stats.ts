/** Statistics Assistant: datasets, sessions and runs. The numbers come from the Python engine (stats/). */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { and, asc, desc, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { statDatasets, statDocuments, statRuns, statSessions } from "@/db/schema";
import { studyBrief, type Intake } from "@/lib/statsIntake";
import { looksLikeStata, splitCommands } from "@/lib/stata";
import { AiUnavailable, interpret, translate, type VarMeta } from "./statsAi";

export class StatsError extends Error {}

/** Largest upload, in MB. The engine needs roughly the file's size in memory, so raise this
 * together with the engine's plan (about 100 MB fits the free 512 MB instance). */
export const maxDatasetMb = () => Math.max(1, Number(process.env.STATS_MAX_MB) || 100);
const EXTENSIONS = ["dta", "sav", "xlsx", "xls", "csv", "tsv", "txt"];

export type TableOut = { title: string; columns: string[]; rows: string[][]; note: string; groups: number[] };
export type CommandResult = {
  command: string;
  ok: boolean;
  skipped?: boolean;
  error?: string;
  log?: string;
  tables?: TableOut[];
  notes?: string[];
  summary?: Record<string, unknown>;
  changesData?: boolean;
  images?: { title: string; png: string; width?: number; height?: number }[];
};
type Overview = { nObs: number; nVars: number; variables: VarMeta[]; importNotes?: string[]; importFixes?: string[] };

// ───────── engine ─────────

const engineBase = () => process.env.STATS_URL?.replace(/\/$/, "");
const WAKE_MS = 100_000; // a sleeping free-plan engine takes 30-60 s to start
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const UA = { "user-agent": "TheTrueScholars-App/1.0 (+https://thetruescholars.com)" };
let healthyAt = 0; // last time the engine answered; skip the health check for a minute after that
let blockedUntil = 0; // the host answered 429 (too many requests): leave it alone until then

const retryAfter = (r: Response) => {
  const s = Number(r.headers.get("retry-after"));
  return Number.isFinite(s) && s > 0 ? Math.min(s, 120) * 1000 : 30_000;
};

/**
 * Waits until the engine answers /health. On the free hosting plan it sleeps after ~15 minutes
 * without use, and while it starts the host answers 503 "loading" straight away. Checks back off
 * (2.5 s, 5 s, 10 s…) so a slow start never turns into a flood of requests, and a 429 from the
 * host stops them altogether for a while.
 */
export async function ping(maxMs = WAKE_MS) {
  const base = engineBase();
  if (!base) return false;
  if (Date.now() - healthyAt < 60_000) return true;
  if (Date.now() < blockedUntil) return false;
  const until = Date.now() + maxMs;
  for (let wait = 2_500; Date.now() < until; wait = Math.min(wait * 2, 15_000)) {
    const r = await fetch(base + "/health", { headers: UA, signal: AbortSignal.timeout(15_000), cache: "no-store" }).catch(() => null);
    if (r?.ok) {
      healthyAt = Date.now();
      return true;
    }
    if (r?.status === 429) {
      blockedUntil = Date.now() + retryAfter(r);
      console.error("stats engine: host answered 429 (rate limited)");
      return false;
    }
    await pause(Math.min(wait, Math.max(0, until - Date.now())));
  }
  return false;
}

const WAKING = new Set([502, 503, 504]);

export async function engine<T>(route: string, body: unknown, raw = false): Promise<T> {
  const base = engineBase();
  if (!base) throw new StatsError("The statistics engine is not connected yet.");
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(base + route, {
        method: "POST",
        headers: { "content-type": "application/json", "x-stats-key": process.env.STATS_KEY ?? "", ...UA },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180_000),
        cache: "no-store",
      });
    } catch {
      res = null; // unreachable: probably still starting
    }
    if (res?.status === 429) {
      blockedUntil = Date.now() + retryAfter(res);
      if (attempt >= 1) throw new StatsError("The statistics engine is busy right now. Please try again in a minute.");
      await pause(Math.min(retryAfter(res), 10_000));
      continue;
    }
    if (res && !WAKING.has(res.status)) {
      if (!res.ok) {
        const detail = await res.json().then((j: { detail?: string }) => j.detail).catch(() => null);
        throw new StatsError(typeof detail === "string" ? detail : "The statistics engine could not finish that. Try again.");
      }
      healthyAt = Date.now();
      return (raw ? res.arrayBuffer() : res.json()) as Promise<T>;
    }
    // Asleep, starting or restarting: wait for it once, then try again.
    if (attempt >= 1 || !(await ping())) {
      throw new StatsError("The statistics engine is taking longer than usual to start. Please try again in a minute.");
    }
  }
}

// ───────── sessions ─────────

export function checkUpload(name: string, size: number) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (!EXTENSIONS.includes(ext)) throw new StatsError("Upload a Stata (.dta), SPSS (.sav), Excel (.xlsx) or CSV file.");
  if (size === 0) throw new StatsError("That file is empty.");
  if (size > maxDatasetMb() * 1024 * 1024) throw new StatsError(`Datasets can be up to ${maxDatasetMb()} MB.`);
}

/** `gz` is the file gzip-compressed (smaller to store and to move; the engine unpacks it). */
/** New uploads open the intake funnel first; the sample dataset goes straight to the workspace. */
export async function createSession(db: DB, ownerId: string, file: { name: string; size: number; gz: Buffer }, opts: { sample?: boolean; analyst?: boolean; prefill?: Partial<Intake> } = {}) {
  checkUpload(file.name, file.size);
  const name = file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "Dataset";
  const [ds] = await db.insert(statDatasets).values({ ownerId, name, fileName: file.name, size: file.size, data: file.gz }).returning({ id: statDatasets.id });
  let o: Overview;
  try {
    o = await engine<Overview>("/load", { datasetId: ds.id, history: [] });
  } catch (err) {
    await db.delete(statDatasets).where(eq(statDatasets.id, ds.id));
    throw err;
  }
  const [s] = await db
    .insert(statSessions)
    .values({ ownerId, datasetId: ds.id, title: name, nObs: o.nObs, nVars: o.nVars, variables: o.variables, intake: { ...(opts.prefill ?? {}), status: opts.sample ? "sample" : opts.analyst ? "done" : "open", step: 0 } satisfies Intake })
    .returning({ id: statSessions.id });
  if (o.importNotes?.length) {
    // What converting a CSV/Excel file changed, or what a Stata/SPSS file needs before analysis, shown at the top of the session.
    const native = /\.(dta|sav|zsav)$/i.test(file.name);
    await db.insert(statRuns).values({ sessionId: s.id, input: native ? "Checked your data" : "Converted to Stata format", mode: "NOTE", status: "IMPORT", explanation: o.importNotes.join("\n"), commands: (o.importFixes ?? []).slice(0, 40) });
  }
  return s.id;
}

export const SAMPLE_FILE = "ghana_households_simulated.dta";

export async function createSampleSession(db: DB, ownerId: string) {
  const bytes = await readFile(path.join(process.cwd(), "stats", "sample", SAMPLE_FILE));
  return createSession(db, ownerId, { name: SAMPLE_FILE, size: bytes.length, gz: gzipSync(bytes) }, { sample: true });
}

export async function listSessions(db: DB, ownerId: string) {
  return db
    .select({ id: statSessions.id, title: statSessions.title, nObs: statSessions.nObs, nVars: statSessions.nVars, updatedAt: statSessions.updatedAt, fileName: statDatasets.fileName })
    .from(statSessions)
    .innerJoin(statDatasets, eq(statDatasets.id, statSessions.datasetId))
    .where(eq(statSessions.ownerId, ownerId))
    .orderBy(desc(statSessions.updatedAt));
}

export async function getSession(db: DB, ownerId: string, id: string) {
  const [s] = await db
    .select({ id: statSessions.id, title: statSessions.title, datasetId: statSessions.datasetId, history: statSessions.history, nObs: statSessions.nObs, nVars: statSessions.nVars, variables: statSessions.variables, lastEstimation: statSessions.lastEstimation, lastMargins: statSessions.lastMargins, intake: statSessions.intake, fileName: statDatasets.fileName, createdAt: statSessions.createdAt })
    .from(statSessions)
    .innerJoin(statDatasets, eq(statDatasets.id, statSessions.datasetId))
    .where(and(eq(statSessions.id, id), eq(statSessions.ownerId, ownerId)));
  if (!s) return null;
  return { ...s, variables: s.variables as VarMeta[], intake: (s.intake as Intake | null) ?? null };
}
export type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;

export async function listRuns(db: DB, sessionId: string) {
  const rows = await db.select().from(statRuns).where(eq(statRuns.sessionId, sessionId)).orderBy(asc(statRuns.createdAt));
  return rows.map((r) => ({ ...r, results: (r.results as CommandResult[] | null) ?? [] }));
}
export type Run = Awaited<ReturnType<typeof listRuns>>[number];

async function mustSession(db: DB, ownerId: string, id: string) {
  const s = await getSession(db, ownerId, id);
  if (!s) throw new StatsError("Session not found.");
  return s;
}

async function mustRun(db: DB, ownerId: string, runId: string) {
  const [r] = await db.select().from(statRuns).where(eq(statRuns.id, runId));
  if (!r) throw new StatsError("Run not found.");
  const s = await mustSession(db, ownerId, r.sessionId);
  return { run: r, session: s };
}

/**
 * What the user told the intake funnel, plus the text of their questionnaire or codebook (trimmed),
 * so every plain-English request in the session is planned with the study in mind.
 */
export async function studyContext(db: DB, session: Pick<Session, "id" | "intake">, maxDocChars = 14_000) {
  const brief = studyBrief(session.intake);
  const docs = await db.select({ kind: statDocuments.kind, fileName: statDocuments.fileName, text: statDocuments.text }).from(statDocuments).where(eq(statDocuments.sessionId, session.id)).orderBy(asc(statDocuments.createdAt));
  let room = maxDocChars;
  const parts: string[] = [];
  for (const d of docs) {
    if (!d.text || room <= 0) continue;
    const t = d.text.slice(0, room);
    room -= t.length;
    parts.push(`${d.kind === "INSTRUMENT" ? "Questionnaire or interview guide" : "Codebook"} (${d.fileName}):\n${t}`);
  }
  return [brief, ...parts].filter(Boolean).join("\n\n");
}

// ───────── running ─────────

/** Stata typed by the user runs at once; English becomes a plan the user confirms. */
export async function submit(db: DB, ownerId: string, sessionId: string, input: string, mode: "auto" | "stata" | "english" | "full" = "auto") {
  const text = input.trim();
  if (!text) throw new StatsError("Type a request or a command.");
  if (text.length > 4000) throw new StatsError("That is too long. Split it into smaller requests.");
  const session = await mustSession(db, ownerId, sessionId);
  const isStata = mode === "stata" || (mode === "auto" && looksLikeStata(text));
  const full = mode === "full";
  if (isStata) {
    const commands = splitCommands(text);
    if (commands.length > 40) throw new StatsError("Run at most 40 commands at a time.");
    const [r] = await db.insert(statRuns).values({ sessionId, input: text, mode: "STATA", commands, status: "PLAN" }).returning({ id: statRuns.id });
    await execute(db, session, r.id, commands, text, false);
    return r.id;
  }
  const recent = (await listRuns(db, sessionId)).filter((r) => r.status === "DONE").slice(-6).flatMap((r) => (r.mode === "PYTHON" ? [`* (Python analysis) ${r.input}`] : r.commands));
  let plan;
  try {
    plan = await translate(text, { vars: session.variables, nObs: session.nObs, history: session.history, recent, study: await studyContext(db, session) }, { full });
  } catch (err) {
    if (err instanceof AiUnavailable) throw new StatsError(err.message);
    throw err;
  }
  if (plan.python) {
    const [p] = await db.insert(statRuns).values({ sessionId, input: text, mode: "PYTHON", commands: [plan.python], status: "PLAN", explanation: plan.explanation }).returning({ id: statRuns.id });
    await touch(db, sessionId);
    return p.id;
  }
  const status = plan.commands.length ? "PLAN" : "CLARIFY";
  const [r] = await db
    .insert(statRuns)
    .values({ sessionId, input: full ? `Full analysis: ${text}` : text, mode: "ENGLISH", commands: plan.commands, status, explanation: plan.clarification && !plan.commands.length ? plan.clarification : plan.explanation })
    .returning({ id: statRuns.id });
  await touch(db, sessionId);
  return r.id;
}

/** Runs a confirmed plan; the user may have edited the commands. */
export async function confirm(db: DB, ownerId: string, runId: string, edited?: string) {
  const { run, session } = await mustRun(db, ownerId, runId);
  if (run.status !== "PLAN") throw new StatsError("This plan has already been handled.");
  if (run.mode === "PYTHON") {
    const code = (edited ?? run.commands[0] ?? "").trim();
    if (!code) throw new StatsError("There is no code to run.");
    if (code.length > 20_000) throw new StatsError("That code is too long.");
    return executePython(db, session, runId, code, run.input);
  }
  const commands = edited !== undefined ? splitCommands(edited) : run.commands;
  if (!commands.length) throw new StatsError("There is nothing to run.");
  await execute(db, session, runId, commands, run.input, true);
}

export async function cancel(db: DB, ownerId: string, runId: string) {
  const { run } = await mustRun(db, ownerId, runId);
  if (run.status === "PLAN" || run.status === "CLARIFY") await db.update(statRuns).set({ status: "CANCELLED" }).where(eq(statRuns.id, runId));
}

async function execute(db: DB, session: Session, runId: string, commands: string[], input: string, explain: boolean) {
  let out: { results: CommandResult[]; changed: boolean; dataset?: Overview; kept?: string[]; lastEstimation?: string | null; lastMargins?: string };
  try {
    out = await engine("/run", { datasetId: session.datasetId, history: session.history, commands, lastEstimation: session.lastEstimation, lastMargins: session.lastMargins });
  } catch (err) {
    await db.update(statRuns).set({ status: "ERROR", commands, results: [{ command: commands[0], ok: false, error: err instanceof Error ? err.message : "failed" }] }).where(eq(statRuns.id, runId));
    throw err;
  }
  const ok = out.results.every((r) => r.ok);
  await db.update(statRuns).set({ status: ok ? "DONE" : "ERROR", commands, results: out.results }).where(eq(statRuns.id, runId));
  // The model and margins carry over to later requests (predict, estat, margins, marginsplot).
  const memory = { ...(out.lastEstimation ? { lastEstimation: out.lastEstimation } : {}), ...(out.lastMargins ? { lastMargins: out.lastMargins } : {}) };
  if (out.changed && out.dataset) {
    const kept = out.kept ?? out.results.filter((r) => r.ok && r.changesData).map((r) => r.command);
    await db
      .update(statSessions)
      .set({ history: [...session.history, ...kept], nObs: out.dataset.nObs, nVars: out.dataset.nVars, variables: out.dataset.variables, ...memory })
      .where(eq(statSessions.id, session.id));
  } else if (Object.keys(memory).length) {
    await db.update(statSessions).set(memory).where(eq(statSessions.id, session.id));
  } else {
    await touch(db, session.id);
  }
  if (explain && ok) await explainRun(db, runId, input, out.results).catch(() => null);
}

/** Open analysis: approved Python, run in the engine's sandbox. It reads the data; it never changes it. */
async function executePython(db: DB, session: Session, runId: string, code: string, input: string) {
  let out: { results: CommandResult[] };
  try {
    out = await engine("/python", { datasetId: session.datasetId, history: session.history, code, title: input.replace(/\s+/g, " ").slice(0, 80) });
  } catch (err) {
    await db.update(statRuns).set({ status: "ERROR", commands: [code], results: [{ command: "python", ok: false, error: err instanceof Error ? err.message : "failed" }] }).where(eq(statRuns.id, runId));
    throw err;
  }
  const ok = out.results.every((r) => r.ok);
  await db.update(statRuns).set({ status: ok ? "DONE" : "ERROR", commands: [code], results: out.results }).where(eq(statRuns.id, runId));
  await touch(db, session.id);
  if (ok) await explainRun(db, runId, input, out.results).catch(() => null);
}

async function explainRun(db: DB, runId: string, input: string, results: CommandResult[]) {
  const analyses = results.filter((r) => r.ok && r.tables?.length && !r.changesData);
  if (!analyses.length) return;
  const [row] = await db.select({ variables: statSessions.variables, history: statSessions.history }).from(statRuns).innerJoin(statSessions, eq(statSessions.id, statRuns.sessionId)).where(eq(statRuns.id, runId));
  // every data change applied so far in the session (this run's are already in history), so the explanation never warns about something already fixed
  const changes = ((row?.history as string[] | null) ?? []).concat(results.filter((r) => r.ok && r.changesData).map((r) => r.command)).filter((c, i, a) => a.indexOf(c) === i);
  const x = await interpret(input, analyses, (row?.variables as VarMeta[] | null) ?? [], { full: input.startsWith("Full analysis: "), changes });
  // stored as JSON; older runs hold plain text, which the page still shows
  if (x) await db.update(statRuns).set({ interpretation: JSON.stringify(x) }).where(eq(statRuns.id, runId));
}

export async function interpretRun(db: DB, ownerId: string, runId: string) {
  const { run } = await mustRun(db, ownerId, runId);
  if (run.status !== "DONE") throw new StatsError("Only finished analyses can be explained.");
  try {
    await explainRun(db, runId, run.input, (run.results as CommandResult[]) ?? []);
  } catch (err) {
    if (err instanceof AiUnavailable) throw new StatsError(err.message);
    throw err;
  }
}

/** Back to the data as uploaded (the run log stays). */
export async function resetData(db: DB, ownerId: string, sessionId: string) {
  const s = await mustSession(db, ownerId, sessionId);
  const o = await engine<Overview>("/load", { datasetId: s.datasetId, history: [] });
  await db.update(statSessions).set({ history: [], nObs: o.nObs, nVars: o.nVars, variables: o.variables, lastEstimation: null, lastMargins: null }).where(eq(statSessions.id, sessionId));
  await db.insert(statRuns).values({ sessionId, input: "Restored the original data", mode: "STATA", status: "RESET" });
}

export async function renameSession(db: DB, ownerId: string, sessionId: string, title: string) {
  const t = title.trim().slice(0, 80);
  if (!t) throw new StatsError("Give the session a name.");
  await mustSession(db, ownerId, sessionId);
  await db.update(statSessions).set({ title: t }).where(eq(statSessions.id, sessionId));
}

export async function deleteSession(db: DB, ownerId: string, sessionId: string) {
  const s = await mustSession(db, ownerId, sessionId);
  await db.delete(statDatasets).where(eq(statDatasets.id, s.datasetId)); // cascades to the session and runs
}

async function touch(db: DB, sessionId: string) {
  await db.update(statSessions).set({ updatedAt: new Date() }).where(eq(statSessions.id, sessionId));
}

// ───────── outputs ─────────

/** A do-file that reproduces the session in Stata itself. */
export function doFile(session: Session, runs: Run[]) {
  const lines = [
    `* ${session.title}`,
    `* The True Scholars Statistics Assistant — do-file generated ${new Date().toISOString().slice(0, 10)}`,
    `* Runs in Stata 14 or later. Put ${session.fileName} in your working directory first.`,
    "",
    "version 14",
    "clear all",
    "set more off",
    "",
  ];
  const ext = session.fileName.split(".").pop()?.toLowerCase();
  let useLine = "";
  const stem = session.fileName.replace(/\.[^.]+$/, "").replace(/"/g, "");
  if (ext === "dta") {
    useLine = `use "${session.fileName.replace(/"/g, "")}", clear`;
  } else {
    // Stata's own importers name variables differently from ours, so start from the exact original as .dta.
    lines.splice(2, 1, `* Runs in Stata 14 or later. First download "Original data (.dta)" from the Export menu`, `* and save it as ${stem}_original.dta in your working directory.`);
    useLine = `use "${stem}_original.dta", clear`;
  }
  lines.push(useLine, "");
  for (const r of runs) {
    if (r.status === "RESET") {
      lines.push("* Restored the original data", useLine, "");
      continue;
    }
    if (r.status !== "DONE" && r.status !== "ERROR") continue;
    if (r.mode === "PYTHON") {
      if (r.status !== "DONE") continue;
      lines.push(`* ${r.input.replace(/\n/g, " ")}`, "* Advanced analysis run in Python (no Stata command does this directly). The code, for your records:");
      lines.push(...(r.commands[0] ?? "").split("\n").map((l) => `*   ${l}`), "");
      continue;
    }
    const okCommands = r.results.filter((x) => x.ok).map((x) => x.command);
    if (!okCommands.length) continue;
    lines.push(r.mode === "ENGLISH" || r.input.startsWith("OLS analyst") ? `* ${r.input.replace(/\n/g, " ")}` : "*" + "-".repeat(40));
    lines.push(...okCommands, "");
  }
  return lines.join("\n");
}

export function imagesFor(runs: Run[]) {
  return runs.flatMap((r) => r.results.filter((x) => x.ok).flatMap((x) => x.images ?? []));
}

export function tablesFor(runs: Run[]) {
  return runs.flatMap((r) => r.results.filter((x) => x.ok).flatMap((x) => x.tables ?? []));
}
