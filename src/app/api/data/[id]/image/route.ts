import { auth } from "@/auth";
import { getDb } from "@/db";
import { pageImage } from "@/server/paperData";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One page image, for the project's owner only (?key=…). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.verified) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const key = new URL(req.url).searchParams.get("key") ?? "";
  const f = await pageImage(getDb(), session.user.id, id, key).catch(() => null);
  if (!f) return new Response("Not found", { status: 404 });
  return new Response(f.bytes as BodyInit, { headers: { "content-type": f.mimeType, "cache-control": "private, max-age=86400, immutable" } });
}
