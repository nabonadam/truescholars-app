import { auth } from "@/auth";
import { getDb } from "@/db";
import { getOls, olsDoFile, reportDocx } from "@/server/olsAnalyst";
import { StatsError } from "@/server/stats";
import { download, slug } from "../../_shared";

export const runtime = "nodejs";

/** The OLS analyst's outputs: ?file=report (Word write-up), dofile (the analysis in the course's do-file template) or table1|table2|table3 (PNG, for slides). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await auth();
  if (!s?.user?.verified) return new Response("Not found", { status: 404 });
  const db = getDb();
  const file = new URL(req.url).searchParams.get("file") ?? "report";
  try {
    if (file === "dofile") {
      const d = await olsDoFile(db, s.user.id, id);
      return download(d.text, "text/plain; charset=utf-8", d.name);
    }
    if (file === "report") {
      const r = await reportDocx(db, s.user.id, id);
      return download(r.bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", r.name);
    }
    const { session, state } = await getOls(db, s.user.id, id);
    const where = { table1: ["describe", "table1Png"], table2: ["models", "table2Png"], table3: ["final", "table3Png"] } as const;
    const w = where[file as keyof typeof where];
    const png = w && (state?.results[w[0]]?.payload[w[1]] as string | undefined);
    if (!png) return new Response("Not found", { status: 404 });
    return download(Buffer.from(png, "base64"), "image/png", `${slug(session.title)}_${file}.png`);
  } catch (err) {
    return new Response(err instanceof StatsError ? err.message : "Export failed", { status: err instanceof StatsError ? 400 : 503 });
  }
}
