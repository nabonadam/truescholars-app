import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { FindError, adminPaperPdf, fulfilPaper } from "@/server/find";
import { readBody } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const admin = async () => {
  const s = await auth();
  return s?.user?.verified && s.user.roles.includes("ADMIN") ? s.user : null;
};

/** The admin uploads the PDF for a requested paper (the raw file as the body). It is read and the client is told. */
export async function POST(req: Request, { params }: { params: Promise<{ paperId: string }> }) {
  if (!(await admin())) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { paperId } = await params;
  try {
    const bytes = await readBody(req, 30 * 1024 * 1024);
    if (!bytes) return NextResponse.json({ error: "That PDF is larger than 30 MB." }, { status: 400 });
    await fulfilPaper(getDb(), paperId, bytes);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof FindError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("find fulfil", err);
    return NextResponse.json({ error: "The upload failed. Please try again." }, { status: 500 });
  }
}

export async function GET(_req: Request, { params }: { params: Promise<{ paperId: string }> }) {
  if (!(await admin())) return new Response("Not found", { status: 404 });
  const { paperId } = await params;
  const f = await adminPaperPdf(getDb(), paperId);
  if (!f) return new Response("Not found", { status: 404 });
  return new Response(f.bytes as BodyInit, { headers: { "content-type": "application/pdf" } });
}
