import { after, NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { MAX_IMAGE_BYTES, P2dError, addFormPage, addSheetPage, readQueue } from "@/server/paperData";
import { hit, readBody } from "@/server/rateLimit";
import { canUse, toolAccessFor } from "@/server/toolAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Uploads one page image: ?kind=form (the blank questionnaire) or ?kind=sheet (a filled-in page).
 * The browser sends pages one at a time, in order. Each completed form is read in the background.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.verified) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { id } = await params;
  const db = getDb();
  if (!canUse(await toolAccessFor(db, "data", session.user))) return NextResponse.json({ error: "Your free trial has ended. Upgrade to add pages." }, { status: 403 });
  if (!(await hit(db, `p2d:upload:${session.user.id}`, 3000, 3600))) return NextResponse.json({ error: "That's a lot of pages in one hour. Please wait a little and try again." }, { status: 429 });
  try {
    const bytes = await readBody(req, MAX_IMAGE_BYTES);
    if (!bytes) return NextResponse.json({ error: "That page image is larger than 8 MB." }, { status: 400 });
    const kind = new URL(req.url).searchParams.get("kind");
    if (kind === "form") return NextResponse.json(await addFormPage(db, session.user.id, id, bytes));
    const out = await addSheetPage(db, session.user.id, id, bytes);
    if (out.formAdded) after(() => readQueue(getDb(), id));
    return NextResponse.json(out);
  } catch (err) {
    if (err instanceof P2dError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("p2d upload", err);
    return NextResponse.json({ error: "That page couldn't be added. Please try again." }, { status: 500 });
  }
}
