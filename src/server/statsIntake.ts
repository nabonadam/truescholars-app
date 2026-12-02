/** The intake funnel's storage: answers, the questionnaire or codebook, what was read from them, and the drafted plan. */

import { and, asc, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { statDocuments, statRuns, statSessions, users } from "@/db/schema";
import { LAST_STEP, cleanPatch, planRequest, reachable, stepProblem, studyBrief, type DocKind, type Intake } from "@/lib/statsIntake";
import { DOC_MAX_MB, DOC_TYPES, IMAGE_MAX_MB, extOf, extractText, isImage } from "./docText";
import { readPdf } from "./lit";
import { StatsError, cancel, getSession, studyContext, submit } from "./stats";
import { AiUnavailable, readStudyDocs, transcribeDocument } from "./statsAi";

const MAX_DOCS = 12;

export type IntakeDoc = { id: string; kind: DocKind; fileName: string; size: number; readable: boolean };

async function mustSession(db: DB, ownerId: string, sessionId: string) {
  const s = await getSession(db, ownerId, sessionId);
  if (!s) throw new StatsError("Session not found.");
  return s;
}

export async function listDocs(db: DB, sessionId: string): Promise<IntakeDoc[]> {
  const rows = await db
    .select({ id: statDocuments.id, kind: statDocuments.kind, fileName: statDocuments.fileName, size: statDocuments.size, text: statDocuments.text })
    .from(statDocuments)
    .where(eq(statDocuments.sessionId, sessionId))
    .orderBy(asc(statDocuments.createdAt));
  return rows.map((r) => ({ id: r.id, kind: r.kind as DocKind, fileName: r.fileName, size: r.size, readable: !!r.text }));
}

async function write(db: DB, sessionId: string, intake: Intake) {
  await db.update(statSessions).set({ intake, updatedAt: new Date() }).where(eq(statSessions.id, sessionId));
  return intake;
}

/** Saves answers from one step. Moving forward is only allowed once the earlier steps are complete. */
export async function saveIntake(db: DB, ownerId: string, sessionId: string, raw: Record<string, unknown>) {
  const s = await mustSession(db, ownerId, sessionId);
  if (s.intake?.status !== "open") throw new StatsError("This dataset is already set up.");
  const patch = cleanPatch(raw, s.variables.map((v) => v.name));
  const next: Intake = { ...s.intake, ...patch };
  if (patch.step !== undefined) {
    const docs = await listDocs(db, sessionId);
    const furthest = reachable(next, docs);
    if (patch.step > furthest) throw new StatsError(stepProblem(next, furthest, docs) ?? "Finish this step first.");
  }
  // a changed answer makes an earlier draft out of date
  const changed = (Object.keys(patch) as (keyof Intake)[]).some((k) => k !== "step" && JSON.stringify(patch[k] ?? null) !== JSON.stringify(s.intake?.[k] ?? null));
  if (next.planRunId && changed) {
    await cancel(db, ownerId, next.planRunId).catch(() => null);
    delete next.planRunId;
  }
  return write(db, sessionId, next);
}

/** Stores a questionnaire, interview guide or codebook and reads its text (the AI transcribes photos and scans). */
export async function addDocument(db: DB, ownerId: string, sessionId: string, kind: DocKind, file: { name: string; bytes: Uint8Array }) {
  const s = await mustSession(db, ownerId, sessionId);
  if (s.intake?.status !== "open") throw new StatsError("This dataset is already set up.");
  const ext = extOf(file.name);
  const mime = DOC_TYPES[ext];
  if (!mime) throw new StatsError("Upload a PDF, Word (.docx), Excel (.xlsx), text or CSV file, or a photo (JPG or PNG). For a .doc file, save it as .docx or PDF first.");
  if (!file.bytes.length) throw new StatsError("That file is empty.");
  const maxMb = isImage(mime) ? IMAGE_MAX_MB : DOC_MAX_MB;
  if (file.bytes.length > maxMb * 1024 * 1024) throw new StatsError(isImage(mime) ? `Photos can be up to ${IMAGE_MAX_MB} MB. Take it again at a lower resolution, or scan it to PDF.` : `Documents can be up to ${DOC_MAX_MB} MB.`);
  if ((await listDocs(db, sessionId)).length >= MAX_DOCS) throw new StatsError(`You can add up to ${MAX_DOCS} documents. Remove one first.`);

  let text: string | null;
  try {
    text = await extractText(file.name, file.bytes, readPdf);
  } catch (err) {
    throw new StatsError(err instanceof Error ? err.message : "That file couldn't be opened.");
  }
  if (text === null && (isImage(mime) || mime === "application/pdf")) {
    try {
      text = (await transcribeDocument(Buffer.from(file.bytes).toString("base64"), mime)) || null;
    } catch (err) {
      if (!(err instanceof AiUnavailable)) console.error("intake transcribe", err);
      text = null; // kept anyway: the upload still counts, and a person can read it
    }
  }
  const [doc] = await db
    .insert(statDocuments)
    .values({ sessionId, kind, fileName: file.name.slice(0, 200), mimeType: mime, size: file.bytes.length, data: Buffer.from(file.bytes), text })
    .returning({ id: statDocuments.id });
  await refreshFindings(db, ownerId, sessionId).catch((err) => {
    if (!(err instanceof AiUnavailable)) console.error("intake findings", err);
  });
  return doc.id;
}

export async function removeDocument(db: DB, ownerId: string, sessionId: string, docId: string) {
  const s = await mustSession(db, ownerId, sessionId);
  if (s.intake?.status !== "open") throw new StatsError("This dataset is already set up.");
  await db.delete(statDocuments).where(and(eq(statDocuments.id, docId), eq(statDocuments.sessionId, sessionId)));
  const left = await listDocs(db, sessionId);
  const intake: Intake = { ...s.intake, findings: left.length ? s.intake.findings : undefined };
  await write(db, sessionId, intake);
  if (left.some((d) => d.readable)) await refreshFindings(db, ownerId, sessionId).catch(() => null);
}

/**
 * Reads the documents against the dataset: a short summary, and a first guess at outcome, predictors and controls,
 * which fills the Variables step only where the user hasn't chosen anything yet.
 */
export async function refreshFindings(db: DB, ownerId: string, sessionId: string) {
  const s = await mustSession(db, ownerId, sessionId);
  if (s.intake?.status !== "open") return null;
  const docs = await db.select({ kind: statDocuments.kind, fileName: statDocuments.fileName, text: statDocuments.text }).from(statDocuments).where(eq(statDocuments.sessionId, sessionId)).orderBy(asc(statDocuments.createdAt));
  const text = docs
    .filter((d) => d.text)
    .map((d) => `${d.kind === "INSTRUMENT" ? "Questionnaire or interview guide" : "Codebook"} (${d.fileName}):\n${d.text}`)
    .join("\n\n");
  if (!text) return null;
  const raw = await readStudyDocs(text, s.variables, studyBrief(s.intake));
  // only names that really are in the dataset, whatever the AI returned
  const names = new Set(s.variables.map((v) => v.name));
  const real = (xs: string[]) => xs.filter((x) => names.has(x));
  const findings = { summary: raw.summary, suggestion: { outcome: real(raw.suggestion.outcome), predictors: real(raw.suggestion.predictors), controls: real(raw.suggestion.controls) } };
  const fresh = (await getSession(db, ownerId, sessionId))?.intake ?? s.intake;
  const fill = (cur: string[] | undefined, sug: string[]) => (cur?.length ? cur : sug);
  await write(db, sessionId, {
    ...fresh,
    findings,
    outcome: fill(fresh.outcome, findings.suggestion.outcome),
    predictors: fill(fresh.predictors, findings.suggestion.predictors),
    controls: fill(fresh.controls, findings.suggestion.controls),
  });
  return findings;
}

/** Drafts the full analysis plan from the answers. Nothing runs until the user approves it. */
export async function draftPlan(db: DB, ownerId: string, sessionId: string) {
  const s = await mustSession(db, ownerId, sessionId);
  const intake = s.intake;
  if (intake?.status !== "open") throw new StatsError("This dataset is already set up.");
  const docs = await listDocs(db, sessionId);
  const furthest = reachable(intake, docs);
  if (furthest < LAST_STEP) throw new StatsError(stepProblem(intake, furthest, docs) ?? "Finish the earlier steps first.");
  if (intake.planRunId) await cancel(db, ownerId, intake.planRunId).catch(() => null);
  const runId = await submit(db, ownerId, sessionId, planRequest(intake), "full");
  await write(db, sessionId, { ...intake, step: LAST_STEP, planRunId: runId });
  return runId;
}

/** The plan run for the review screen. */
export async function planFor(db: DB, sessionId: string, runId: string | undefined) {
  if (!runId) return null;
  const [r] = await db
    .select({ id: statRuns.id, status: statRuns.status, commands: statRuns.commands, explanation: statRuns.explanation, mode: statRuns.mode })
    .from(statRuns)
    .where(and(eq(statRuns.id, runId), eq(statRuns.sessionId, sessionId)));
  return r ?? null;
}

/** The funnel is finished: the workspace opens from now on. */
export async function finishIntake(db: DB, ownerId: string, sessionId: string) {
  const s = await mustSession(db, ownerId, sessionId);
  if (s.intake?.status !== "open") return;
  await write(db, sessionId, { ...s.intake, status: "done", completedAt: new Date().toISOString() });
}

export { studyContext };

/** For the admin page: what people say they want to do with their data, and how far they get. */
export async function intakeSummary(db: DB) {
  const rows = await db.select({ intake: statSessions.intake, roles: users.roles }).from(statSessions).innerJoin(users, eq(users.id, statSessions.ownerId));
  // admins' own test uploads don't count
  const all = rows.filter((r) => !r.roles.includes("ADMIN")).map((r) => r.intake as Intake | null).filter((i): i is Intake => !!i && i.status !== "sample");
  const count = <K extends string>(pick: (i: Intake) => K | undefined) => {
    const m = new Map<K, number>();
    for (const i of all) {
      const k = pick(i);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  return {
    started: all.length,
    finished: all.filter((i) => i.status === "done").length,
    purpose: count((i) => i.purpose),
    source: count((i) => i.source),
    mode: count((i) => (i.step >= 3 ? i.mode ?? "form" : undefined)),
    stoppedAt: count((i) => (i.status === "open" ? (["Purpose", "Data source", "Documents", "Variables", "Review"] as const)[i.step] : undefined)),
    other: all.map((i) => (i.purpose === "other" ? i.purposeOther?.trim() : undefined)).filter((x): x is string => !!x).slice(-10),
  };
}
