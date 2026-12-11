import { getDb } from "@/db";
import { feedXml } from "@/server/listen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A private podcast feed: the token in the address is the key, so it works in any podcast app. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const base = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin;
  const body = await feedXml(getDb(), token.replace(/\.xml$/, ""), base);
  if (!body) return new Response("Not found", { status: 404 });
  return new Response(body, { headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": "private, max-age=300", "x-robots-tag": "noindex" } });
}
