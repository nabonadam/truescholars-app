"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import type { P2dCell, P2dVar } from "@/lib/paperData";
import { requireUser } from "@/server/guards";
import { trackServerEvent } from "@/server/heycatch";
import {
  P2dError,
  buildCodebook,
  clearForm,
  createProject,
  deleteProject,
  deleteSheet,
  dropPending,
  readNext,
  auditMark,
  captureState,
  setCaptureLink,
  startAudit,
  undoLastPage,
  removeFormPage,
  renameProject,
  saveCodebook,
  setCell,
  setDoubleCheck,
  toStatistics,
} from "@/server/paperData";
import { StatsError } from "@/server/stats";
import { canUse, requestToolUpgrade, toolAccessFor } from "@/server/toolAccess";
import { QuotaError, metered } from "@/server/usage";

export type DataState = { error?: string; ok?: string; at?: number } | undefined;

const ENDED = "Your free trial has ended. Your projects and downloads are safe. Upgrade to keep reading forms.";

/** Reading and adding need an active trial or access; viewing, correcting and downloading never do. */
async function worker() {
  const user = await requireUser();
  if (!canUse(await toolAccessFor(getDb(), "data", user))) throw new P2dError(ENDED);
  return user;
}

const known = (err: unknown): { error: string } => {
  if (err instanceof P2dError || err instanceof QuotaError || err instanceof StatsError) return { error: err.message };
  throw err;
};
const refresh = (id: string) => revalidatePath(`/tools/data/${id}`);

export async function createProjectAction(_: DataState, form: FormData): Promise<DataState> {
  let id: string;
  try {
    const user = await worker();
    id = await createProject(getDb(), user.id, String(form.get("title") ?? ""));
    void trackServerEvent(user.id, "data_project_created", {});
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/data/${id}`);
}

export async function renameProjectAction(id: string, title: string): Promise<DataState> {
  try {
    const user = await requireUser();
    await renameProject(getDb(), user.id, id, title);
    refresh(id);
    return { ok: "Renamed." };
  } catch (err) {
    return known(err);
  }
}

export async function deleteProjectAction(id: string): Promise<DataState> {
  try {
    const user = await requireUser();
    await deleteProject(getDb(), user.id, id);
  } catch (err) {
    return known(err);
  }
  revalidatePath("/tools/data");
  redirect("/tools/data");
}

export async function buildCodebookAction(id: string): Promise<DataState> {
  try {
    const user = await worker();
    const n = await metered(getDb(), user, "data", "data.codebook", () => buildCodebook(getDb(), user.id, id));
    void trackServerEvent(user.id, "data_codebook_built", { vars: n });
    refresh(id);
    return { ok: `Found ${n} questions. Check them below.`, at: Date.now() };
  } catch (err) {
    return known(err);
  }
}

export async function removeFormPageAction(id: string, key: string): Promise<DataState> {
  try {
    const user = await requireUser();
    const r = await removeFormPage(getDb(), user.id, id, key);
    refresh(id);
    return { ok: r.removed ? `Page removed, with its ${r.removed} question${r.removed === 1 ? "" : "s"}.` : "Page removed." };
  } catch (err) {
    return known(err);
  }
}

export async function clearFormAction(id: string): Promise<DataState> {
  try {
    const user = await requireUser();
    await clearForm(getDb(), user.id, id);
    refresh(id);
    return { ok: "Cleared." };
  } catch (err) {
    return known(err);
  }
}

export async function saveCodebookAction(id: string, vars: P2dVar[], opts: { approve?: boolean; pagesPerForm?: number }): Promise<DataState> {
  try {
    const user = opts.approve ? await worker() : await requireUser();
    await saveCodebook(getDb(), user.id, id, vars, opts);
    if (opts.approve) void trackServerEvent(user.id, "data_codebook_approved", { vars: vars.length });
    refresh(id);
    return { ok: opts.approve ? "Codebook approved. Now add the filled-in forms." : "Saved.", at: Date.now() };
  } catch (err) {
    return known(err);
  }
}

export async function doubleCheckAction(id: string, on: boolean): Promise<DataState> {
  try {
    const user = await requireUser();
    await setDoubleCheck(getDb(), user.id, id, on);
    refresh(id);
    return { ok: "Saved." };
  } catch (err) {
    return known(err);
  }
}

export async function readNextAction(id: string, sheetId?: string): Promise<(DataState & { done?: number; total?: number; failed?: number; finished?: boolean }) | undefined> {
  try {
    const user = await worker();
    const r = await metered(getDb(), user, "data", "data.read", () => readNext(getDb(), user.id, id, { sheetId }));
    void trackServerEvent(user.id, "data_form_read", {});
    if (r.finished) refresh(id);
    return r;
  } catch (err) {
    return known(err);
  }
}

export async function setCellAction(id: string, sheetId: string, name: string, value: P2dCell["v"] | undefined, confirm = true): Promise<DataState & { cell?: P2dCell }> {
  try {
    const user = await requireUser();
    const cell = await setCell(getDb(), user.id, id, sheetId, name, value, { confirm });
    return { cell };
  } catch (err) {
    return known(err);
  }
}

export async function deleteSheetAction(id: string, sheetId: string): Promise<DataState> {
  try {
    const user = await requireUser();
    await deleteSheet(getDb(), user.id, id, sheetId);
    refresh(id);
    return { ok: "Form removed." };
  } catch (err) {
    return known(err);
  }
}

export async function dropPendingAction(id: string): Promise<DataState> {
  try {
    const user = await requireUser();
    const n = await dropPending(getDb(), user.id, id);
    refresh(id);
    return { ok: `Removed ${n} page${n === 1 ? "" : "s"}.` };
  } catch (err) {
    return known(err);
  }
}

export async function toStatisticsAction(id: string): Promise<DataState> {
  let sid: string;
  try {
    const user = await requireUser();
    sid = await toStatistics(getDb(), user.id, id);
    void trackServerEvent(user.id, "data_sent_to_stats", {});
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/stats/${sid}`);
}

export async function dataUpgradeAction(): Promise<DataState> {
  const user = await requireUser();
  await requestToolUpgrade(getDb(), "data", user);
  return { ok: "sent" };
}

export async function captureStateAction(id: string) {
  const user = await requireUser();
  return captureState(getDb(), user.id, id);
}

export async function undoLastPageAction(id: string): Promise<DataState> {
  try {
    const user = await requireUser();
    await undoLastPage(getDb(), user.id, id);
    return { ok: "Removed." };
  } catch (err) {
    return known(err);
  }
}

export async function captureLinkAction(id: string, on: boolean): Promise<DataState & { token?: string | null }> {
  try {
    const user = on ? await worker() : await requireUser();
    const token = await setCaptureLink(getDb(), user.id, id, on);
    refresh(id);
    return { token };
  } catch (err) {
    return known(err);
  }
}

export async function startAuditAction(id: string, n = 3): Promise<DataState> {
  try {
    const user = await requireUser();
    await startAudit(getDb(), user.id, id, n);
    void trackServerEvent(user.id, "data_spotcheck_started", { n });
    refresh(id);
    return { ok: "Picked." };
  } catch (err) {
    return known(err);
  }
}

export async function auditMarkAction(id: string, sheetId: string, marks: { name: string; value?: P2dCell["v"] }[]) {
  try {
    const user = await requireUser();
    const summary = await auditMark(getDb(), user.id, id, sheetId, marks);
    if (summary?.finished) refresh(id);
    return { summary };
  } catch (err) {
    return known(err);
  }
}
