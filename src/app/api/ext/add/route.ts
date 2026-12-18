import { after, NextResponse } from "next/server";
import { getDb } from "@/db";
import { ConnectorError, addPicked, cleanPicked, userForToken } from "@/server/connector";
import { fetchOne } from "@/server/find";
import { trackServerEvent } from "@/server/heycatch";
import { QuotaError } from "@/server/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * For the Connector: the papers the person ticked go into one of their searches (or a new one).
 * Body: { projectId?, question?, from: "scholar" | "page", items: Picked[] }.
 */
export async function POST(req: Request) {
  const db = getDb();
  const user = await userForToken(db, req.headers.get("authorization"));
  if (!user) return NextResponse.json({ error: "This browser isn't connected. Connect it again from the extension." }, { status: 401 });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Something went wrong sending those papers." }, { status: 400 });
  }
  try {
    const items = cleanPicked(body.items);
    const from = body.from === "page" ? "page" : "scholar";
    const r = await addPicked(db, user, { projectId: typeof body.projectId === "string" ? body.projectId : undefined, question: typeof body.question === "string" ? body.question : undefined }, items, from);
    // download and read each new paper, one at a time, after replying
    after(async () => {
      for (const id of r.added) await fetchOne(getDb(), user.id, r.projectId, id).catch((err) => console.error("connector fetch", id, err));
    });
    void trackServerEvent(user.id, "connector_added", { from, count: r.added.length });
    const base = process.env.APP_URL || "https://app.thetruescholars.com";
    return NextResponse.json({ added: r.added.length, already: r.already, unmatched: r.unmatched, projectId: r.projectId, url: `${base}/tools/find/${r.projectId}` });
  } catch (err) {
    if (err instanceof ConnectorError || err instanceof QuotaError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("connector add", err);
    return NextResponse.json({ error: "Something went wrong sending those papers. Try again." }, { status: 500 });
  }
}
