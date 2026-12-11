"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { findPapers, findProjects, litPapers, litReviews } from "@/db/schema";
import { requireUser } from "@/server/guards";
import { trackServerEvent } from "@/server/heycatch";
import { getAudio } from "@/server/qualStorage";
import { QualError } from "@/server/qual";
import {
  type CiteMode,
  type Kind,
  ListenError,
  addNote,
  audioFor,
  createDoc,
  deleteDoc,
  deleteNote,
  feedToken,
  getDoc,
  listChunks,
  listNotes,
  makeFull,
  makeSummary,
  needsRun,
  rebuildDoc,
  renameDoc,
  resetFeed,
  retryDoc,
  runDoc,
  savePosition,
  saveSettings,
  setPron,
} from "@/server/listen";
import { canUse, endToolAccess, grantToolAccess, requestToolUpgrade, toolAccessFor } from "@/server/toolAccess";
import { QuotaError } from "@/server/usage";

export type ListenState = { error?: string; ok?: string } | undefined;
const ENDED = "Your free trial has ended. Your articles and notes are safe. Upgrade to keep listening.";

async function worker() {
  const user = await requireUser();
  if (!canUse(await toolAccessFor(getDb(), "listen", user))) throw new ListenError(ENDED);
  return user;
}
const known = (err: unknown): { error: string } => {
  if (err instanceof ListenError || err instanceof QuotaError || err instanceof QualError) return { error: err.message };
  throw err;
};

/** Everything the player needs: the article, its script, notes. Restarts a stopped background run. */
export async function listenStatusAction(id: string) {
  const user = await requireUser();
  const db = getDb();
  const d = await getDoc(db, user.id, id);
  if (!d) return null;
  if (needsRun(d) && canUse(await toolAccessFor(db, "listen", user))) after(() => runDoc(getDb(), id));
  const [paper, summary, notes] = await Promise.all([listChunks(db, id, "paper"), listChunks(db, id, "summary"), listNotes(db, id)]);
  return { doc: d, paper, summary, notes };
}

export async function audioAction(id: string, track: string, n: number, voice: string) {
  try {
    const user = await worker();
    return { audio: await audioFor(getDb(), user, id, track === "summary" ? "summary" : "paper", n, voice) };
  } catch (err) {
    return known(err);
  }
}

export async function settingsAction(id: string, s: { voice?: string; speed?: number; skip?: Kind[]; cite?: CiteMode }) {
  const user = await requireUser();
  try {
    return { settings: await saveSettings(getDb(), user.id, id, s) };
  } catch (err) {
    return known(err);
  }
}

export async function positionAction(id: string, pos: { track: string; n: number; at: number }) {
  const user = await requireUser();
  await savePosition(getDb(), user.id, id, pos);
}

export async function pronAction(id: string, list: { term: string; say: string }[]) {
  const user = await requireUser();
  try {
    return { pron: await setPron(getDb(), user.id, id, list) };
  } catch (err) {
    return known(err);
  }
}

export async function summaryAction(id: string): Promise<ListenState> {
  try {
    const user = await worker();
    await makeSummary(getDb(), user, id);
    void trackServerEvent(user.id, "listen_summary", {});
    return { ok: "ready" };
  } catch (err) {
    return known(err);
  }
}

export async function fullAction(id: string, voice: string): Promise<ListenState> {
  try {
    const user = await worker();
    const d = await getDoc(getDb(), user.id, id);
    if (!d) throw new ListenError("Article not found.");
    if (d.full[voice]?.status === "making") return { ok: "making" };
    after(() => makeFull(getDb(), user, id, voice));
    void trackServerEvent(user.id, "listen_full_audio", { voice });
    return { ok: "started" };
  } catch (err) {
    return known(err);
  }
}

export async function noteAction(id: string, note: { track: string; n: number; quote?: string; text: string }): Promise<ListenState> {
  const user = await requireUser();
  try {
    await addNote(getDb(), user.id, id, note);
    return { ok: "saved" };
  } catch (err) {
    return known(err);
  }
}

export async function deleteNoteAction(id: string, noteId: string) {
  const user = await requireUser();
  await deleteNote(getDb(), user.id, id, noteId);
}

export async function retryAction(id: string): Promise<ListenState> {
  try {
    const user = await worker();
    await retryDoc(getDb(), user.id, id);
    after(() => runDoc(getDb(), id));
    return { ok: "started" };
  } catch (err) {
    return known(err);
  }
}

export async function rebuildAction(id: string): Promise<ListenState> {
  try {
    const user = await worker();
    await rebuildDoc(getDb(), user.id, id);
    after(() => runDoc(getDb(), id));
    return { ok: "started" };
  } catch (err) {
    return known(err);
  }
}

export async function renameAction(id: string, title: string): Promise<ListenState> {
  const user = await requireUser();
  try {
    await renameDoc(getDb(), user.id, id, title);
    revalidatePath(`/tools/listen/${id}`);
    return { ok: "saved" };
  } catch (err) {
    return known(err);
  }
}

export async function deleteListenAction(id: string) {
  const user = await requireUser();
  await deleteDoc(getDb(), user.id, id);
  revalidatePath("/tools/listen");
  redirect("/tools/listen");
}

export async function feedAction(reset = false) {
  const user = await requireUser();
  return reset ? resetFeed(getDb(), user.id) : feedToken(getDb(), user.id);
}

/** "Listen" from Literature Retrieval or Literature Review: the paper's PDF becomes an article here. */
export async function listenFromAction(source: "find" | "lit", projectId: string, paperId: string): Promise<ListenState> {
  let id: string;
  try {
    const user = await worker();
    const db = getDb();
    let key: string | null = null;
    let meta: { title?: string; authors?: string; year?: number } = {};
    if (source === "find") {
      const [x] = await db
        .select({ key: findPapers.pdfKey, title: findPapers.title, authors: findPapers.authors, year: findPapers.year })
        .from(findPapers)
        .innerJoin(findProjects, eq(findProjects.id, findPapers.projectId))
        .where(and(eq(findPapers.id, paperId), eq(findProjects.id, projectId), eq(findProjects.ownerId, user.id)));
      if (x) {
        key = x.key;
        const a = (x.authors as string[]) ?? [];
        meta = { title: x.title, authors: a.length > 2 ? `${a[0]} and colleagues` : a.join(" and "), year: x.year ?? undefined };
      }
    } else {
      const [x] = await db
        .select({ key: litPapers.fileKey, meta: litPapers.meta })
        .from(litPapers)
        .innerJoin(litReviews, eq(litReviews.id, litPapers.reviewId))
        .where(and(eq(litPapers.id, paperId), eq(litReviews.id, projectId), eq(litReviews.ownerId, user.id)));
      if (x) {
        key = x.key;
        const m = (x.meta ?? {}) as { title?: string; authors?: string[] | string; year?: number };
        const a = Array.isArray(m.authors) ? m.authors : m.authors ? [m.authors] : [];
        meta = { title: m.title, authors: a.length > 2 ? `${a[0]} and colleagues` : a.join(" and ") || undefined, year: Number(m.year) || undefined };
      }
    }
    if (!key) throw new ListenError("That paper has no PDF to read.");
    const f = await getAudio(db, key);
    if (!f) throw new ListenError("That paper's PDF couldn't be found.");
    id = await createDoc(db, user.id, f.bytes, meta.title ?? "Article", { kind: source, ref: paperId, ...meta });
    after(() => runDoc(getDb(), id));
    void trackServerEvent(user.id, "listen_created", { source });
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/listen/${id}`);
}

export async function listenUpgradeAction(): Promise<ListenState> {
  const user = await requireUser();
  await requestToolUpgrade(getDb(), "listen", user);
  return { ok: "sent" };
}

// ───────── admin ─────────

export async function listenGrantAction(_p: ListenState, form: FormData): Promise<ListenState> {
  await requireUser("ADMIN");
  try {
    const r = await grantToolAccess(getDb(), "listen", String(form.get("email") ?? ""), Number(form.get("days")), String(form.get("note") ?? ""));
    revalidatePath("/admin/listen");
    return { ok: `${r.name ?? "They"} now has Article Reader access until ${r.until.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}.` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "That didn't work." };
  }
}

export async function listenEndAccessAction(userId: string) {
  await requireUser("ADMIN");
  await endToolAccess(getDb(), "listen", userId);
  revalidatePath("/admin/listen");
}
