import { auth } from "@/auth";
import { getDb } from "@/db";
import { audioResponse } from "@/lib/audioResponse";
import { fullBytes, getDoc, notesMarkdown } from "@/server/listen";
import { getAudio } from "@/server/qualStorage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "article";

/** ?what=mp3&voice=… (the whole paper) | notes (Markdown) | pdf (the original). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.verified) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const db = getDb();
  const d = await getDoc(db, session.user.id, id);
  if (!d) return new Response("Not found", { status: 404 });
  const url = new URL(req.url);
  const what = url.searchParams.get("what") ?? "mp3";
  if (what === "notes") return new Response(await notesMarkdown(db, session.user.id, id), { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${slug(d.title)}_notes.md"` } });
  if (what === "pdf") {
    const f = d.pdfKey ? await getAudio(db, d.pdfKey) : null;
    if (!f) return new Response("Not found", { status: 404 });
    return new Response(f.bytes as BodyInit, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${slug(d.title)}.pdf"` } });
  }
  const f = await fullBytes(db, id, url.searchParams.get("voice") ?? "");
  if (!f) return new Response("Not ready", { status: 404 });
  return audioResponse(req, f.bytes, { filename: `${slug(d.title)}.mp3`, inline: url.searchParams.get("inline") === "1" });
}
