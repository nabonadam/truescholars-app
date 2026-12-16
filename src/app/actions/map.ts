"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { trackServerEvent } from "@/server/heycatch";
import { FindError, downloadPdf, fetchOne } from "@/server/find";
import { ListenError, createDoc, runDoc } from "@/server/listen";
import { MapError, addToProject, buildMap, createMap, deleteMap, getMap, needsBuild, rebuildMap, refreshStatuses } from "@/server/researchMap";
import { canUse, toolAccessFor } from "@/server/toolAccess";
import { QuotaError } from "@/server/usage";

export type MapState = { error?: string; ok?: string } | undefined;

async function worker() {
  const user = await requireUser();
  if (!canUse(await toolAccessFor(getDb(), "find", user))) throw new MapError("Research Maps come with Literature Retrieval. Your free trial has ended: upgrade to make more maps.");
  return user;
}
const known = (err: unknown): { error: string } => {
  if (err instanceof MapError || err instanceof FindError || err instanceof QuotaError || err instanceof ListenError) return { error: err.message };
  throw err;
};

export async function createMapAction(_: MapState, form: FormData): Promise<MapState> {
  let id: string;
  try {
    const user = await worker();
    id = await createMap(getDb(), user.id, { query: String(form.get("query") ?? ""), size: Number(form.get("size")) });
    after(() => buildMap(getDb(), id));
    void trackServerEvent(user.id, "map_created", { from: "papers" });
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/map/${id}`);
}

export async function mapFromProjectAction(projectId: string): Promise<MapState> {
  let id: string;
  try {
    const user = await worker();
    id = await createMap(getDb(), user.id, { projectId });
    after(() => buildMap(getDb(), id));
    void trackServerEvent(user.id, "map_created", { from: "search" });
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/map/${id}`);
}

/** A new map centred on one paper of this map. */
export async function mapFromPaperAction(workId: string): Promise<MapState> {
  let id: string;
  try {
    const user = await worker();
    id = await createMap(getDb(), user.id, { query: workId });
    after(() => buildMap(getDb(), id));
    void trackServerEvent(user.id, "map_created", { from: "paper" });
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/map/${id}`);
}

export async function mapStatusAction(id: string) {
  const user = await requireUser();
  const db = getDb();
  const m = await getMap(db, user.id, id);
  if (!m) return null;
  if (needsBuild(m) && canUse(await toolAccessFor(db, "find", user))) after(() => buildMap(getDb(), id));
  const graph = m.status === "ready" ? await refreshStatuses(db, m) : m.graph;
  return { ...m, graph };
}

export async function rebuildMapAction(id: string, size?: number): Promise<MapState> {
  try {
    const user = await worker();
    await rebuildMap(getDb(), user.id, id, size);
    after(() => buildMap(getDb(), id));
    return { ok: "started" };
  } catch (err) {
    return known(err);
  }
}

export async function deleteMapAction(id: string) {
  const user = await requireUser();
  await deleteMap(getDb(), user.id, id);
  revalidatePath("/tools/map");
  redirect("/tools/map");
}

/** Adds a map paper to the linked search: downloaded and read now if free, else retrieved by the team. */
export async function addToFolderAction(mapId: string, workId: string): Promise<MapState> {
  try {
    const user = await worker();
    const db = getDb();
    const m = await getMap(db, user.id, mapId);
    const paperId = await addToProject(db, user.id, mapId, workId);
    after(async () => {
      await fetchOne(getDb(), user.id, m!.projectId!, paperId).catch((e) => console.error("map add", e));
    });
    void trackServerEvent(user.id, "map_add_to_folder", {});
    return { ok: "Added. It's being downloaded and read; if there's no free copy, our team will retrieve it." };
  } catch (err) {
    return known(err);
  }
}

/** Opens a map paper in the Article Reader, from its free copy. */
export async function listenToWorkAction(mapId: string, workId: string): Promise<MapState> {
  let id: string;
  try {
    const user = await requireUser();
    const db = getDb();
    if (!canUse(await toolAccessFor(db, "listen", user))) throw new MapError("Listening needs the Article Reader. Your trial has ended: upgrade to listen.");
    const m = await getMap(db, user.id, mapId);
    const n = m?.graph && [...m.graph.nodes, ...m.graph.foundations, ...m.graph.frontier].find((x) => x.id === workId);
    if (!n) throw new MapError("Paper not found on this map.");
    const urls = [n.oaUrl, n.doi ? `https://doi.org/${n.doi}` : undefined].filter((u): u is string => !!u);
    const bytes = urls.length ? await downloadPdf(urls) : null;
    if (!bytes) throw new MapError("No free copy of this paper could be downloaded. Add it to your folder and our team will retrieve it.");
    id = await createDoc(db, user.id, bytes, n.title, { kind: "find", ref: n.id, title: n.title, authors: n.authors.length > 2 ? `${n.authors[0]} and colleagues` : n.authors.join(" and "), year: n.year });
    after(() => runDoc(getDb(), id));
  } catch (err) {
    return known(err);
  }
  redirect(`/tools/listen/${id}`);
}
