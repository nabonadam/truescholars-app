import { auth } from "@/auth";
import { getDb } from "@/db";
import { getMap, mapCsv, mapRis } from "@/server/researchMap";

export const dynamic = "force-dynamic";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 50) || "map";

/** ?what=csv | ris */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.verified) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const m = await getMap(getDb(), session.user.id, id);
  if (!m?.graph) return new Response("Not found", { status: 404 });
  const what = new URL(req.url).searchParams.get("what");
  if (what === "ris") return new Response(mapRis(m), { headers: { "content-type": "application/x-research-info-systems", "content-disposition": `attachment; filename="${slug(m.title)}.ris"` } });
  return new Response(mapCsv(m), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${slug(m.title)}.csv"` } });
}
