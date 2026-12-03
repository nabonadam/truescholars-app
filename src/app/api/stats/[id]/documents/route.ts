import { auth } from "@/auth";
import { getDb } from "@/db";
import { hit } from "@/server/rateLimit";
import { StatsError } from "@/server/stats";
import { addDocument } from "@/server/statsIntake";
import { DOC_MAX_MB } from "@/server/docText";
import { metered } from "@/server/usage";

export const runtime = "nodejs";
export const maxDuration = 300; // photos and scans are transcribed by the AI

/** The intake funnel's questionnaire, interview guide or codebook. The browser sends the raw file as the body. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.verified) return Response.json({ error: "Sign in again to upload." }, { status: 401 });
  const { id } = await params;
  const kind = new URL(req.url).searchParams.get("kind") === "CODEBOOK" ? "CODEBOOK" : "INSTRUMENT";
  if (!(await hit(getDb(), `stats:doc:${session.user.id}`, 40, 3600))) return Response.json({ error: "That's a lot of uploads in one hour. Please wait a little and try again." }, { status: 429 });
  const name = decodeURIComponent(req.headers.get("x-file-name") ?? "").trim() || "document";
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > DOC_MAX_MB * 1024 * 1024) return Response.json({ error: `Documents can be up to ${DOC_MAX_MB} MB.` }, { status: 400 });
  try {
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > DOC_MAX_MB * 1024 * 1024) throw new StatsError(`Documents can be up to ${DOC_MAX_MB} MB.`);
    // reading a scan or photo, and reading the documents for the variables, are AI calls: record them
    const user = { id: session.user.id, roles: session.user.roles ?? [] };
    const docId = await metered(getDb(), user, "stats", "stats.document", () => addDocument(getDb(), session.user.id, id, kind, { name, bytes }), { soft: true });
    return Response.json({ id: docId });
  } catch (err) {
    if (err instanceof StatsError) return Response.json({ error: err.message }, { status: 400 });
    console.error("stats document", err);
    return Response.json({ error: "The upload did not finish. Check your connection and try again." }, { status: 500 });
  }
}
