import { auth } from "@/auth";
import { getDb } from "@/db";
import { listTesters, testersCsv } from "@/server/testers";

export const dynamic = "force-dynamic";

export async function GET() {
  const s = await auth();
  if (!s?.user?.verified || !s.user.roles.includes("ADMIN")) return new Response("Not found", { status: 404 });
  return new Response(testersCsv(await listTesters(getDb())), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="testers.csv"' } });
}
