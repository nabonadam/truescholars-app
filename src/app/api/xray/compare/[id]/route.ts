import { auth } from "@/auth";
import { getDb } from "@/db";
import { compareCsv, getCompare, papersOf } from "@/server/xrayExtras";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The comparison matrix as a CSV spreadsheet. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return new Response("Sign in first.", { status: 401 });
  const { id } = await params;
  const db = getDb();
  const c = await getCompare(db, session.user.id, id);
  if (!c) return new Response("Not found", { status: 404 });
  const papers = await papersOf(db, session.user.id, c.xrayIds);
  return new Response("﻿" + compareCsv(papers, c.result), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="Paper comparison.csv"` } });
}
