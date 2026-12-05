import { auth } from "@/auth";
import { getDb } from "@/db";
import { P2dError, auditCsv, codebookCsv, csvBytes, getProject, labelledFile } from "@/server/paperData";
import { trackServerEvent } from "@/server/heycatch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const TYPES = { csv: "text/csv; charset=utf-8", codebook: "text/csv; charset=utf-8", spotcheck: "text/csv; charset=utf-8", dta: "application/x-stata-dta", sav: "application/x-spss-sav", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } as const;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "data";

/** The dataset: ?fmt=csv | xlsx | dta | sav, or the codebook (?fmt=codebook). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.verified) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const db = getDb();
  const fmt = (new URL(req.url).searchParams.get("fmt") ?? "csv") as keyof typeof TYPES;
  if (!(fmt in TYPES)) return new Response("Unknown format", { status: 400 });
  const p = await getProject(db, session.user.id, id);
  if (!p) return new Response("Not found", { status: 404 });
  try {
    const bytes = fmt === "csv" ? await csvBytes(db, session.user.id, id) : fmt === "codebook" ? await codebookCsv(db, session.user.id, id) : fmt === "spotcheck" ? await auditCsv(db, session.user.id, id) : (await labelledFile(db, session.user.id, id, fmt)).bytes;
    const name = fmt === "codebook" ? `${slug(p.title)}_codebook.csv` : fmt === "spotcheck" ? `${slug(p.title)}_spotcheck.csv` : `${slug(p.title)}.${fmt}`;
    void trackServerEvent(session.user.id, "data_downloaded", { format: fmt });
    return new Response(bytes as BodyInit, { headers: { "content-type": TYPES[fmt], "content-disposition": `attachment; filename="${name}"` } });
  } catch (err) {
    return new Response(err instanceof P2dError ? err.message : "That download failed. Please try again.", { status: err instanceof P2dError ? 400 : 503 });
  }
}
