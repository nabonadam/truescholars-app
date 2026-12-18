"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { ConnectorError, LIMITS, addPicked, createConnectorToken, parseReferences, revokeConnection } from "@/server/connector";
import { fetchOne } from "@/server/find";
import { QuotaError } from "@/server/usage";

/** A token for this browser's Connector. The page hands it straight to the extension. */
export async function connectBrowserAction(label: string): Promise<{ token?: string; error?: string }> {
  const user = await requireUser();
  const token = await createConnectorToken(getDb(), user.id, String(label || "Browser").slice(0, 80));
  return { token };
}

export async function disconnectBrowserAction(id: string) {
  const user = await requireUser();
  await revokeConnection(getDb(), user.id, id);
  revalidatePath("/settings");
}

/** Papers from a reference file (exported from Google Scholar, Zotero, Mendeley…) into a search. */
export async function importReferencesAction(projectId: string, form: FormData): Promise<{ ok?: string; error?: string }> {
  const user = await requireUser();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose a .ris or .bib file first." };
  if (file.size > 3 * 1024 * 1024) return { error: "That file is larger than 3 MB." };
  const items = parseReferences(await file.text());
  if (!items.length) return { error: "No papers were found in that file. Export it as RIS or BibTeX and try again." };
  try {
    const r = await addPicked(getDb(), user, { projectId }, items.slice(0, LIMITS.fileItems), "file");
    after(async () => {
      for (const id of r.added) await fetchOne(getDb(), user.id, projectId, id).catch((err) => console.error("import fetch", id, err));
    });
    revalidatePath(`/tools/find/${projectId}`);
    const parts = [`${r.added.length} paper${r.added.length === 1 ? "" : "s"} added`];
    if (r.already) parts.push(`${r.already} already in this search`);
    return { ok: `${parts.join(", ")}. Their free copies are being downloaded and read now.` };
  } catch (err) {
    if (err instanceof ConnectorError || err instanceof QuotaError) return { error: err.message };
    throw err;
  }
}
