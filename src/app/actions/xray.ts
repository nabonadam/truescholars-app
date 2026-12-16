"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { trackServerEvent } from "@/server/heycatch";
import { ENDED, XrayError, createXray, deleteXray, getXray, needsRun, retryXray, runXray, sourcePdf, xrayAccess, xrayPdf, type SourceKind } from "@/server/xray";
import { ListenError, createDoc, runDoc } from "@/server/listen";
import { MapError, buildMap, createMap } from "@/server/researchMap";
import { canUse, toolAccessFor } from "@/server/toolAccess";
import { compareNeedsRun, createCompare, deleteCompare, getCompare, makeBriefing, makeCite, makeLevel, makeMethod, makeReplicate, makeViva, markViva, retryCompare, runCompare, startBriefing, type Level } from "@/server/xrayExtras";
import { QuotaError } from "@/server/usage";

export type XrayState = { error?: string } | undefined;

async function worker() {
  const user = await requireUser();
  if (!(await xrayAccess(getDb(), user)).ok) throw new XrayError(ENDED);
  return user;
}
const known = (err: unknown): { error: string } => {
  if (err instanceof XrayError || err instanceof QuotaError) return { error: err.message };
  throw err;
};

/** X-ray a paper the person already has in Literature Retrieval, Literature Review or the Article Reader. */
export async function xrayFromAction(kind: Exclude<SourceKind, "upload">, paperId: string, parentId?: string): Promise<XrayState> {
  let id: string;
  try {
    const user = await worker();
    const db = getDb();
    const { bytes, meta } = await sourcePdf(db, user.id, kind, paperId, parentId);
    id = await createXray(db, user.id, bytes, meta.title ?? "Paper", { kind, ref: paperId, ...meta });
    after(() => runXray(getDb(), id));
    void trackServerEvent(user.id, "xray_created", { source: kind });
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/xray/${id}`);
}

/** Progress while the paper is read; restarts a run that stopped. */
export async function xrayStatusAction(id: string) {
  const user = await requireUser();
  const x = await getXray(getDb(), user.id, id);
  if (!x) return null;
  if (needsRun(x)) after(() => runXray(getDb(), id));
  return { status: x.status, stage: x.stage, error: x.error };
}

export async function retryXrayAction(id: string): Promise<XrayState> {
  try {
    const user = await worker();
    await retryXray(getDb(), user.id, id);
    after(() => runXray(getDb(), id));
  } catch (err) {
    return known(err);
  }
  revalidatePath(`/tools/xray/${id}`);
}

export async function deleteXrayAction(id: string) {
  const user = await requireUser();
  await deleteXray(getDb(), user.id, id);
  redirect("/tools/xray");
}

/** Opens the X-rayed paper in the Article Reader. */
export async function xrayListenAction(id: string): Promise<XrayState> {
  let to: string;
  try {
    const user = await requireUser();
    const db = getDb();
    const x = await getXray(db, user.id, id);
    if (!x) throw new XrayError("That X-ray doesn't exist.");
    if (x.source === "listen" && x.sourceRef) to = `/tools/listen/${x.sourceRef}`;
    else {
      if (!canUse(await toolAccessFor(db, "listen", user))) throw new XrayError("Your Article Reader trial has ended. Upgrade it to listen to papers.");
      const f = await xrayPdf(db, user.id, id);
      if (!f) throw new XrayError("The PDF couldn't be found.");
      const docId = await createDoc(db, user.id, f.bytes, x.title, { kind: "upload", title: x.title, authors: x.authors ?? undefined, year: x.year ?? undefined });
      after(() => runDoc(getDb(), docId));
      to = `/tools/listen/${docId}`;
    }
  } catch (err) {
    if (err instanceof ListenError) return { error: err.message };
    return known(err);
  }
  redirect(to);
}

/** A Research Map centred on the X-rayed paper. */
export async function xrayMapAction(id: string): Promise<XrayState> {
  let mapId: string;
  try {
    const user = await requireUser();
    const db = getDb();
    const x = await getXray(db, user.id, id);
    if (!x) throw new XrayError("That X-ray doesn't exist.");
    if (!canUse(await toolAccessFor(db, "find", user))) throw new XrayError("Research Maps come with Literature Retrieval. Your trial has ended: upgrade to make maps.");
    mapId = await createMap(db, user.id, { query: x.doi || x.data?.meta.doi || x.title });
    after(() => buildMap(getDb(), mapId));
  } catch (err) {
    if (err instanceof MapError) return { error: err.message };
    return known(err);
  }
  redirect(`/tools/map/${mapId}`);
}

// ───────── extras ─────────


const extra = async <T,>(fn: (user: { id: string; roles: string[] }) => Promise<T>): Promise<{ ok: T } | { error: string }> => {
  try {
    const user = await requireUser();
    return { ok: await fn(user) };
  } catch (err) {
    return known(err);
  }
};

export async function xrayCiteAction(id: string) {
  return extra((u) => makeCite(getDb(), u, id));
}
export async function xrayMethodAction(id: string) {
  return extra((u) => makeMethod(getDb(), u, id));
}
export async function xrayReplicateAction(id: string, setting: string) {
  return extra((u) => makeReplicate(getDb(), u, id, setting));
}
export async function xrayLevelAction(id: string, level: Level) {
  return extra((u) => makeLevel(getDb(), u, id, level));
}
export async function xrayVivaAction(id: string) {
  return extra((u) => makeViva(getDb(), u, id));
}
export async function xrayMarkAction(id: string, n: number, answer: string) {
  return extra((u) => markViva(getDb(), u, id, n, answer));
}
export async function xrayBriefingAction(id: string) {
  return extra(async (u) => {
    if (await startBriefing(getDb(), u, id)) after(() => makeBriefing(getDb(), u.id, id));
    return true;
  });
}
export async function xrayBriefingStatusAction(id: string) {
  const user = await requireUser();
  const x = await getXray(getDb(), user.id, id);
  return x?.extras.briefing ?? null;
}

/** Sends the paper's model to the Statistics Assistant: the next dataset uploaded there is set up to rerun it. */
export async function xrayRerunAction(id: string): Promise<XrayState> {
  try {
    const user = await requireUser();
    const db = getDb();
    const method = await makeMethod(db, user, id);
    if (!method.model) throw new XrayError("This paper has no statistical model to rerun.");
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/stats?replicate=${id}`);
}

export async function compareAction(ids: string[]): Promise<XrayState> {
  let cid: string;
  try {
    const user = await worker();
    cid = await createCompare(getDb(), user.id, ids);
    after(() => runCompare(getDb(), cid));
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/xray/compare/${cid}`);
}
export async function compareStatusAction(id: string) {
  const user = await requireUser();
  const c = await getCompare(getDb(), user.id, id);
  if (!c) return null;
  if (compareNeedsRun(c)) after(() => runCompare(getDb(), id));
  return { status: c.status, error: c.error };
}
export async function retryCompareAction(id: string): Promise<XrayState> {
  try {
    const user = await worker();
    await retryCompare(getDb(), user.id, id);
    after(() => runCompare(getDb(), id));
  } catch (err) {
    return known(err);
  }
  revalidatePath(`/tools/xray/compare/${id}`);
}
export async function deleteCompareAction(id: string) {
  const user = await requireUser();
  await deleteCompare(getDb(), user.id, id);
  redirect("/tools/xray");
}
