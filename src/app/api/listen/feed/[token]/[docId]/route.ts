import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { listenDocs } from "@/db/schema";
import { audioResponse } from "@/lib/audioResponse";
import { feedOwner, fullBytes } from "@/server/listen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: Request, { params }: { params: Promise<{ token: string; docId: string }> }) {
  const { token, docId } = await params;
  const db = getDb();
  const owner = await feedOwner(db, token);
  if (!owner) return new Response("Not found", { status: 404 });
  const [d] = await db.select({ id: listenDocs.id }).from(listenDocs).where(and(eq(listenDocs.id, docId), eq(listenDocs.ownerId, owner)));
  if (!d) return new Response("Not found", { status: 404 });
  const f = await fullBytes(db, docId, new URL(req.url).searchParams.get("voice") ?? "");
  if (!f) return new Response("Not found", { status: 404 });
  return audioResponse(req, f.bytes);
}
