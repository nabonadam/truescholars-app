"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { ENDED } from "@/lib/statsCopy";
import { accessFor, canRun, requestUpgrade } from "@/server/statsAccess";
import { StatsError, cancel, confirm, createSampleSession, deleteSession, interpretRun, renameSession, resetData, submit } from "@/server/stats";
import { QuotaError, metered } from "@/server/usage";
import { draftPlan, finishIntake, removeDocument, saveIntake } from "@/server/statsIntake";
import type { Intake } from "@/lib/statsIntake";
import { analyst } from "@/lib/statsAnalysts";

/** Running analyses needs an active trial or access; viewing and downloading never does. */
async function runner() {
  const user = await requireUser();
  const access = await accessFor(getDb(), user);
  if (!canRun(access)) throw new StatsError(ENDED);
  return user;
}

export type StatsState = { error?: string; ok?: number; runId?: string } | undefined;

const known = (err: unknown): StatsState => {
  if (err instanceof StatsError || err instanceof QuotaError) return { error: err.message };
  throw err;
};

export async function sampleAction(_prev?: StatsState, form?: FormData): Promise<StatsState> {
  const analyst = analystOf(form?.get("analyst"));
  let user;
  try {
    user = await runner();
  } catch (err) {
    return known(err);
  }
  let id: string;
  try {
    id = await createSampleSession(getDb(), user.id);
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/stats/${id}${analyst ? `/${analyst}` : ""}`);
}

/** A custom analyst's slug from a form or header, only when it is a live analyst. */
function analystOf(v: unknown) {
  return typeof v === "string" && analyst(v) ? v : null;
}

const page = (id: string) => revalidatePath(`/tools/stats/${id}`);

export async function submitAction(sessionId: string, input: string, mode: "auto" | "stata" | "english" | "full"): Promise<StatsState> {
  let user;
  try {
    user = await runner();
  } catch (err) {
    return known(err);
  }
  try {
    // soft: typed Stata commands don't use the AI, so they're never limited
    const runId = await metered(getDb(), user, "stats", "stats.ask", () => submit(getDb(), user.id, sessionId, input, mode), { soft: true });
    page(sessionId);
    return { ok: Date.now(), runId };
  } catch (err) {
    page(sessionId);
    return known(err);
  }
}

export async function confirmAction(sessionId: string, runId: string, commands?: string): Promise<StatsState> {
  let user;
  try {
    user = await runner();
  } catch (err) {
    return known(err);
  }
  try {
    await metered(getDb(), user, "stats", "stats.run", () => confirm(getDb(), user.id, runId, commands), { soft: true });
    page(sessionId);
    return { ok: Date.now(), runId };
  } catch (err) {
    page(sessionId);
    return known(err);
  }
}

export async function cancelAction(sessionId: string, runId: string): Promise<StatsState> {
  const user = await requireUser();
  await cancel(getDb(), user.id, runId).catch(known);
  page(sessionId);
  return { ok: Date.now() };
}

export async function interpretAction(sessionId: string, runId: string): Promise<StatsState> {
  let user;
  try {
    user = await runner();
  } catch (err) {
    return known(err);
  }
  try {
    await metered(getDb(), user, "stats", "stats.interpret", () => interpretRun(getDb(), user.id, runId), { soft: true });
  } catch (err) {
    return known(err);
  }
  page(sessionId);
  return { ok: Date.now(), runId };
}

export async function resetAction(sessionId: string): Promise<StatsState> {
  let user;
  try {
    user = await runner();
  } catch (err) {
    return known(err);
  }
  try {
    await resetData(getDb(), user.id, sessionId);
  } catch (err) {
    return known(err);
  }
  page(sessionId);
  return { ok: Date.now() };
}

export async function renameAction(sessionId: string, title: string): Promise<StatsState> {
  const user = await requireUser();
  try {
    await renameSession(getDb(), user.id, sessionId, title);
  } catch (err) {
    return known(err);
  }
  page(sessionId);
  return { ok: Date.now() };
}

export async function deleteAction(sessionId: string) {
  const user = await requireUser();
  await deleteSession(getDb(), user.id, sessionId);
  revalidatePath("/tools/stats");
  redirect("/tools/stats");
}

export async function upgradeRequestAction(): Promise<StatsState> {
  const user = await requireUser();
  await requestUpgrade(getDb(), user);
  revalidatePath("/tools/stats/upgrade");
  revalidatePath("/dashboard");
  return { ok: Date.now() };
}

// ───────── intake funnel ─────────

export type IntakeState = { error?: string; intake?: Intake; ok?: number } | undefined;

export async function intakeSaveAction(sessionId: string, patch: Record<string, unknown>): Promise<IntakeState> {
  const user = await requireUser();
  try {
    const intake = await saveIntake(getDb(), user.id, sessionId, patch);
    return { intake, ok: Date.now() };
  } catch (err) {
    return known(err);
  }
}

export async function intakeRemoveDocAction(sessionId: string, docId: string): Promise<IntakeState> {
  const user = await requireUser();
  try {
    await metered(getDb(), user, "stats", "stats.document", () => removeDocument(getDb(), user.id, sessionId, docId), { soft: true });
  } catch (err) {
    return known(err);
  }
  page(sessionId);
  return { ok: Date.now() };
}

/** Drafts the analysis plan from the answers. It only plans: nothing runs until the user approves. */
export async function intakeDraftAction(sessionId: string): Promise<IntakeState> {
  let user;
  try {
    user = await runner();
  } catch (err) {
    return known(err);
  }
  try {
    await metered(getDb(), user, "stats", "stats.ask", () => draftPlan(getDb(), user.id, sessionId), { soft: true });
  } catch (err) {
    page(sessionId);
    return known(err);
  }
  page(sessionId);
  return { ok: Date.now() };
}

/** The user approved the plan: it runs, the funnel closes and the workspace opens with the results. */
export async function intakeApproveAction(sessionId: string, runId: string): Promise<IntakeState> {
  let user;
  try {
    user = await runner();
  } catch (err) {
    return known(err);
  }
  try {
    await metered(getDb(), user, "stats", "stats.run", () => confirm(getDb(), user.id, runId), { soft: true });
  } catch (err) {
    page(sessionId);
    return known(err);
  }
  await finishIntake(getDb(), user.id, sessionId);
  redirect(`/tools/stats/${sessionId}`);
}

/** Straight to the workspace: used when the assistant needs a question answered, or can't draft a plan right now. */
/** The intake answers are kept; the session opens in the OLS analyst instead of the workspace. */
export async function intakeOpenOlsAction(sessionId: string): Promise<IntakeState> {
  const user = await requireUser();
  await finishIntake(getDb(), user.id, sessionId);
  redirect(`/tools/stats/${sessionId}/ols`);
}

export async function intakeOpenWorkspaceAction(sessionId: string): Promise<IntakeState> {
  const user = await requireUser();
  await finishIntake(getDb(), user.id, sessionId);
  redirect(`/tools/stats/${sessionId}`);
}
