import { after, NextResponse } from "next/server";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { MAX_IMAGE_BYTES, P2dError, addSheetPage, captureState, projectByToken, readQueue, undoLastPage } from "@/server/paperData";
import { hit, readBody } from "@/server/rateLimit";
import { canUse, toolAccessFor } from "@/server/toolAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * A helper's capture link: no account needed, upload only. The helper sees the form count and the
 * next page to photograph, never any answers. Reading uses the project owner's allowance.
 */
async function owner(token: string) {
  const db = getDb();
  const p = await projectByToken(db, token);
  if (!p || !p.approved) return null;
  const [u] = await db.select({ id: users.id, roles: users.roles }).from(users).where(eq(users.id, p.ownerId));
  return u ? { db, p, u } : null;
}

const gone = () => NextResponse.json({ error: "This capture link has been switched off. Ask for a new one." }, { status: 404 });

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const o = await owner(token);
  if (!o) return gone();
  const s = await captureState(o.db, o.u.id, o.p.id);
  return NextResponse.json({ title: s.title, perForm: s.perForm, forms: s.forms, waiting: s.waiting, nextForm: s.nextForm, nextPage: s.nextPage });
}

/** POST an image = add the next page; POST ?undo=1 = take back the last photo of an unfinished form. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const o = await owner(token);
  if (!o) return gone();
  if (!canUse(await toolAccessFor(o.db, "data", o.u))) return NextResponse.json({ error: "The project owner's access has ended, so pages can't be added right now." }, { status: 403 });
  if (!(await hit(o.db, `p2d:capture:${token}`, 3000, 3600))) return NextResponse.json({ error: "That's a lot of pages in one hour. Please wait a little and try again." }, { status: 429 });
  try {
    if (new URL(req.url).searchParams.get("undo")) {
      await undoLastPage(o.db, o.u.id, o.p.id);
      return NextResponse.json({ ok: true });
    }
    const bytes = await readBody(req, MAX_IMAGE_BYTES);
    if (!bytes) return NextResponse.json({ error: "That photo is larger than 8 MB." }, { status: 400 });
    const out = await addSheetPage(o.db, o.u.id, o.p.id, bytes);
    if (out.formAdded) after(() => readQueue(getDb(), o.p.id));
    return NextResponse.json(out);
  } catch (err) {
    if (err instanceof P2dError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("p2d capture", err);
    return NextResponse.json({ error: "That photo couldn't be added. Please try again." }, { status: 500 });
  }
}
