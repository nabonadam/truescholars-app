"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { trackServerEvent } from "@/server/heycatch";
import { FindError, type FindPlan, createProject, deleteProject, getProject, listPapers, markUnavailable, proposePlan, reopen, requestPaper, runProject, savePlan } from "@/server/find";
import { QualError } from "@/server/qual";
import { canUse, endToolAccess, grantToolAccess, requestToolUpgrade, toolAccessFor } from "@/server/toolAccess";
import { QuotaError, metered } from "@/server/usage";

export type FindState = { error?: string; ok?: string } | undefined;

const ENDED = "Your free trial has ended. Your searches and downloads are safe. Upgrade to find more papers.";
const STALE_MS = 10 * 60_000;

async function worker() {
  const user = await requireUser();
  if (!canUse(await toolAccessFor(getDb(), "find", user))) throw new FindError(ENDED);
  return user;
}

const known = (err: unknown): { error: string } => {
  if (err instanceof FindError || err instanceof QuotaError || err instanceof QualError) return { error: err.message };
  throw err;
};

export async function createSearchAction(_: FindState, form: FormData): Promise<FindState> {
  let id: string;
  try {
    const user = await worker();
    const db = getDb();
    id = await createProject(db, user.id, String(form.get("question") ?? ""), Number(form.get("target")));
    void trackServerEvent(user.id, "find_search_created", { target: Number(form.get("target")) });
    // the first plan is proposed straight away, so the page opens with something to check
    await metered(db, user, "find", "find.plan", () => proposePlan(db, user.id, id)).catch(() => undefined);
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/find/${id}`);
}

export async function proposePlanAction(id: string): Promise<FindState> {
  try {
    const user = await worker();
    const db = getDb();
    await metered(db, user, "find", "find.plan", () => proposePlan(db, user.id, id));
    revalidatePath(`/tools/find/${id}`);
    return { ok: "Plan ready" };
  } catch (err) {
    return known(err);
  }
}

export async function savePlanAction(id: string, plan: FindPlan, target: number, approve: boolean): Promise<FindState> {
  try {
    const user = approve ? await worker() : await requireUser();
    const db = getDb();
    await savePlan(db, user.id, id, plan, target, approve);
    if (approve) {
      void trackServerEvent(user.id, "find_search_started", { target });
      after(() => runProject(getDb(), id));
    }
    revalidatePath(`/tools/find/${id}`);
    return { ok: approve ? "Started" : "Saved" };
  } catch (err) {
    return known(err);
  }
}

/** What the page polls while a search runs; restarts a run that stopped (a server restart, for instance). */
export async function findStatusAction(id: string) {
  const user = await requireUser();
  const db = getDb();
  const p = await getProject(db, user.id, id);
  if (!p) return null;
  const busy = p.planApproved && !["done", "failed"].includes(p.stage) && !p.error;
  if (busy && (!p.runningAt || Date.now() - p.runningAt.getTime() > STALE_MS) && canUse(await toolAccessFor(db, "find", user))) after(() => runProject(getDb(), id));
  return { project: p, papers: await listPapers(db, id) };
}

export async function continueAction(id: string, target?: number): Promise<FindState> {
  try {
    const user = await worker();
    await reopen(getDb(), user.id, id, target);
    after(() => runProject(getDb(), id));
    revalidatePath(`/tools/find/${id}`);
    return { ok: "Carrying on" };
  } catch (err) {
    return known(err);
  }
}

export async function requestPaperAction(id: string, paperId: string): Promise<FindState> {
  try {
    const user = await requireUser();
    await requestPaper(getDb(), user.id, id, paperId);
    void trackServerEvent(user.id, "find_paper_requested", {});
    return { ok: "Requested" };
  } catch (err) {
    return known(err);
  }
}

export async function deleteSearchAction(id: string) {
  const user = await requireUser();
  await deleteProject(getDb(), user.id, id);
  revalidatePath("/tools/find");
  redirect("/tools/find");
}

export async function findUpgradeAction(): Promise<FindState> {
  const user = await requireUser();
  await requestToolUpgrade(getDb(), "find", user);
  return { ok: "sent" };
}

// ───────── admin ─────────

export async function markUnavailableAction(paperId: string, note: string): Promise<FindState> {
  await requireUser("ADMIN");
  try {
    await markUnavailable(getDb(), paperId, note);
    revalidatePath("/admin/find");
    return { ok: "Marked" };
  } catch (err) {
    return known(err);
  }
}

export async function findGrantAction(_p: FindState, form: FormData): Promise<FindState> {
  await requireUser("ADMIN");
  try {
    const r = await grantToolAccess(getDb(), "find", String(form.get("email") ?? ""), Number(form.get("days")), String(form.get("note") ?? ""));
    revalidatePath("/admin/find");
    return { ok: `${r.name ?? "They"} now has Literature Retrieval access until ${r.until.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}.` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "That didn't work." };
  }
}

export async function findEndAccessAction(userId: string) {
  await requireUser("ADMIN");
  await endToolAccess(getDb(), "find", userId);
  revalidatePath("/admin/find");
}
