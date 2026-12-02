"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { ENDED } from "@/lib/statsCopy";
import { accessFor, canRun } from "@/server/statsAccess";
import { StatsError } from "@/server/stats";
import { approveStage, previewStage, profileVars, restartOls, runStage, saveQuestion, saveTexts, setOptions, setRemedies, setTests, startOls } from "@/server/olsAnalyst";
import type { OlsState, PrepItem, Remedies, Stage } from "@/lib/olsAnalyst";

export type OlsResult = { error?: string; state?: OlsState; commands?: string[]; tests?: unknown[]; warnings?: string[] };

/** Running anything needs an active trial or access; the analyst's steps are engine runs, not AI. */
async function runner() {
  const user = await requireUser();
  const access = await accessFor(getDb(), user);
  if (!canRun(access)) throw new StatsError(ENDED);
  return user;
}

async function wrap(sessionId: string, fn: (userId: string) => Promise<Omit<OlsResult, "error">>): Promise<OlsResult> {
  try {
    const user = await runner();
    const out = await fn(user.id);
    revalidatePath(`/tools/stats/${sessionId}/ols`);
    return out;
  } catch (err) {
    if (err instanceof StatsError) return { error: err.message };
    throw err;
  }
}

export async function olsStartAction(sessionId: string, mode: "general" | "course") {
  return wrap(sessionId, async (uid) => ({ state: await startOls(getDb(), uid, sessionId, mode) }));
}
export async function olsRestartAction(sessionId: string) {
  return wrap(sessionId, async (uid) => ({ state: await restartOls(getDb(), uid, sessionId) }));
}
export async function olsSaveAction(sessionId: string, patch: Partial<OlsState>) {
  return wrap(sessionId, async (uid) => ({ state: await saveQuestion(getDb(), uid, sessionId, patch) }));
}
export async function olsProfileAction(sessionId: string) {
  return wrap(sessionId, async (uid) => ({ state: await profileVars(getDb(), uid, sessionId) }));
}
export async function olsPreviewAction(sessionId: string, stage: Stage, items?: PrepItem[]) {
  return wrap(sessionId, async (uid) => previewStage(getDb(), uid, sessionId, stage, items));
}
export async function olsRunAction(sessionId: string, stage: Stage, items?: PrepItem[]) {
  return wrap(sessionId, async (uid) => ({ state: await runStage(getDb(), uid, sessionId, stage, items) }));
}
export async function olsApproveAction(sessionId: string, stage: Stage, note?: string) {
  return wrap(sessionId, async (uid) => ({ state: await approveStage(getDb(), uid, sessionId, stage, note) }));
}
export async function olsRemediesAction(sessionId: string, remedies: Remedies) {
  return wrap(sessionId, async (uid) => ({ state: await setRemedies(getDb(), uid, sessionId, remedies) }));
}
export async function olsTextsAction(sessionId: string, texts: OlsState["texts"]) {
  return wrap(sessionId, async (uid) => ({ state: await saveTexts(getDb(), uid, sessionId, texts) }));
}
export async function olsTestsAction(sessionId: string, tests: Record<string, "ttest" | "anova" | "pwcorr" | null>) {
  return wrap(sessionId, async (uid) => ({ state: await setTests(getDb(), uid, sessionId, tests) }));
}
export async function olsOptionsAction(sessionId: string, options: { beta?: boolean; nestedF?: boolean }) {
  return wrap(sessionId, async (uid) => ({ state: await setOptions(getDb(), uid, sessionId, options) }));
}
