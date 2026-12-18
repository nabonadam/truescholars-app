import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { searchesFor, userForToken } from "@/server/connector";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** For the Connector: who is connected, and the searches papers can go to. */
export async function GET(req: Request) {
  const db = getDb();
  const user = await userForToken(db, req.headers.get("authorization"));
  if (!user) return NextResponse.json({ error: "This browser isn't connected. Connect it again from the extension." }, { status: 401 });
  const searches = await searchesFor(db, user.id);
  return NextResponse.json({ name: user.name ?? user.email, searches: searches.map((x) => ({ id: x.id, title: x.title })) });
}
