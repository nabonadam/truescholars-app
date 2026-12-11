import { auth } from "@/auth";
import { getDb } from "@/db";
import { audioResponse } from "@/lib/audioResponse";
import { audioBytes } from "@/server/listen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; audioId: string }> }) {
  const session = await auth();
  if (!session?.user?.verified) return new Response("Not found", { status: 404 });
  const { id, audioId } = await params;
  const f = await audioBytes(getDb(), session.user.id, id, audioId);
  if (!f) return new Response("Not found", { status: 404 });
  return audioResponse(req, f.bytes);
}
