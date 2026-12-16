import { auth } from "@/auth";
import { getDb } from "@/db";
import { audioResponse } from "@/lib/audioResponse";
import { getXray, xrayMarkdown, xrayPdf } from "@/server/xray";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The paper's PDF, to open at the page a quote comes from (?download=1 to save it). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return new Response("Sign in first.", { status: 401 });
  const { id } = await params;
  const db = getDb();
  const url = new URL(req.url);
  const x = await getXray(db, session.user.id, id);
  if (!x) return new Response("Not found", { status: 404 });
  const base = x.title.replace(/[^\w\s-]/g, "").trim().slice(0, 80) || "paper";
  if (url.searchParams.get("what") === "md")
    return new Response(xrayMarkdown(x), { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${base} - X-ray.md"` } });
  const f = await xrayPdf(db, session.user.id, id);
  if (!f) return new Response("Not found", { status: 404 });
  const name = `${base}.pdf`;
  return audioResponse(req, f.bytes, { type: "application/pdf", filename: name, inline: !url.searchParams.get("download") });
}
