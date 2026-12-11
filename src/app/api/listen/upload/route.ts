import { after } from "next/server";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { trackServerEvent } from "@/server/heycatch";
import { ListenError, createDoc, runDoc } from "@/server/listen";
import { readBody } from "@/server/rateLimit";
import { canUse, toolAccessFor } from "@/server/toolAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** The PDF as the raw body; its file name in x-file-name. */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.verified) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const db = getDb();
  const user = { id: session.user.id, roles: session.user.roles };
  if (!canUse(await toolAccessFor(db, "listen", user))) return NextResponse.json({ error: "Your free trial has ended. Upgrade to add more articles." }, { status: 403 });
  const bytes = await readBody(req, 40 * 1024 * 1024);
  if (!bytes) return NextResponse.json({ error: "That PDF is larger than 40 MB." }, { status: 400 });
  try {
    const name = decodeURIComponent(req.headers.get("x-file-name") ?? "Article.pdf").slice(0, 300);
    const id = await createDoc(db, user.id, bytes, name);
    after(() => runDoc(getDb(), id));
    void trackServerEvent(user.id, "listen_created", { source: "upload" });
    return NextResponse.json({ id });
  } catch (err) {
    if (err instanceof ListenError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("listen upload", err);
    return NextResponse.json({ error: "The upload failed. Please try again." }, { status: 500 });
  }
}
