import { auth } from "@/auth";
import { getDb } from "@/db";
import { FindError, folderZip, getProject, paperPdf, papersCsv, papersRis } from "@/server/find";
import { trackServerEvent } from "@/server/heycatch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 50) || "papers";

/** ?what=zip (the folder) | csv (the spreadsheet) | ris (references) | pdf&paper=<id> (one paper). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.verified) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const db = getDb();
  const url = new URL(req.url);
  const what = url.searchParams.get("what") ?? "zip";
  const p = await getProject(db, session.user.id, id);
  if (!p) return new Response("Not found", { status: 404 });
  try {
    const name = slug(p.title);
    if (what === "pdf") {
      const f = await paperPdf(db, session.user.id, id, url.searchParams.get("paper") ?? "");
      if (!f) return new Response("Not found", { status: 404 });
      return new Response(f.bytes as BodyInit, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${encodeURIComponent(f.name)}"` } });
    }
    void trackServerEvent(session.user.id, "find_downloaded", { what });
    if (what === "csv") return new Response((await papersCsv(db, session.user.id, id)) as BodyInit, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}_papers.csv"` } });
    if (what === "ris") return new Response((await papersRis(db, session.user.id, id)) as BodyInit, { headers: { "content-type": "application/x-research-info-systems", "content-disposition": `attachment; filename="${name}.ris"` } });
    const z = await folderZip(db, session.user.id, id);
    return new Response(z.bytes as BodyInit, { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${name}.zip"` } });
  } catch (err) {
    return new Response(err instanceof FindError ? err.message : "That download failed. Please try again.", { status: err instanceof FindError ? 400 : 503 });
  }
}
