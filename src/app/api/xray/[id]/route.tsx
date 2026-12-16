import { ImageResponse } from "next/og";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { audioResponse } from "@/lib/audioResponse";
import { XrayError, getXray, xrayMarkdown, xrayPdf, type Xray } from "@/server/xray";
import { briefingAudio, highlightedPdf } from "@/server/xrayExtras";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * The paper's PDF, to open at the page a quote comes from (?download=1 to save it), and what's made from it:
 * ?what=md (the X-ray as Markdown), ?what=highlighted (the PDF with the X-ray drawn on it),
 * ?what=briefing (the audio briefing), ?what=card (a share image).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return new Response("Sign in first.", { status: 401 });
  const { id } = await params;
  const db = getDb();
  const url = new URL(req.url);
  const what = url.searchParams.get("what");
  const x = await getXray(db, session.user.id, id);
  if (!x) return new Response("Not found", { status: 404 });
  const base = x.title.replace(/[^\w\s-]/g, "").trim().slice(0, 80) || "paper";
  const inline = !url.searchParams.get("download");
  if (what === "md") return new Response(xrayMarkdown(x), { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${base} - X-ray.md"` } });
  if (what === "card") return card(x, url.searchParams.get("download") ? `${base} - X-ray.png` : null);
  if (what === "briefing") {
    const f = await briefingAudio(db, session.user.id, id);
    if (!f) return new Response("Not found", { status: 404 });
    return audioResponse(req, f.bytes, { type: "audio/mpeg", filename: `${base} - briefing.mp3`, inline });
  }
  if (what === "highlighted") {
    try {
      const bytes = await highlightedPdf(db, session.user.id, id);
      return audioResponse(req, bytes, { type: "application/pdf", filename: `${base} - highlighted.pdf`, inline });
    } catch (err) {
      if (err instanceof XrayError) return new Response(err.message, { status: 400 });
      console.error("xray highlighted", id, err);
      return new Response("The highlighted PDF couldn't be made from this file.", { status: 500 });
    }
  }
  const f = await xrayPdf(db, session.user.id, id);
  if (!f) return new Response("Not found", { status: 404 });
  return audioResponse(req, f.bytes, { type: "application/pdf", filename: `${base}.pdf`, inline });
}

const GREEN = "#0f3d2a";
const AMBER = "#f4a261";
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

/** A 1200×630 summary of the paper, made to share on LinkedIn or X. */
function card(x: Xray, download: string | null) {
  const d = x.data;
  if (!d) return new Response("Not ready", { status: 400 });
  const share = d.appraisal.total ? d.appraisal.met / d.appraisal.total : 0;
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const stats = [
    { label: "Design", value: clip(d.meta.design || "—", 30) },
    { label: "Data from", value: clip(d.design.places.slice(0, 1).join(", ") || "not reported", 30) },
    { label: "Quality check", value: `${fmt(d.appraisal.met)} of ${d.appraisal.total}` },
  ];
  const finding = d.results.findings[0]?.text ?? d.argument.claim.text;
  // sizes shrink with longer text, and each block has its own fixed space, so nothing runs into anything
  const title = clip(d.meta.title, 120);
  const tSize = title.length > 90 ? 34 : title.length > 60 ? 38 : 44;
  const one = clip(d.meta.oneLine, title.length > 90 ? 120 : 150);
  const quote = clip(finding, title.length > 60 ? 0 : 150);
  const img = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#fbf4e8", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", flexDirection: "column", background: GREEN, color: "white", padding: "34px 56px 28px", height: 250 }}>
          <div style={{ display: "flex", fontSize: 20, color: AMBER, fontWeight: 700, letterSpacing: 2 }}>PAPER X-RAY</div>
          <div style={{ display: "flex", fontSize: tSize, fontWeight: 800, lineHeight: 1.12, marginTop: 10, overflow: "hidden", maxHeight: tSize * 1.12 * 3 }}>{title}</div>
          <div style={{ display: "flex", fontSize: 21, marginTop: "auto", color: "#cfe0d6" }}>{clip([d.meta.authors, d.meta.year].filter(Boolean).join(" · "), 90)}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", padding: "24px 56px 0", height: 228, overflow: "hidden" }}>
          <div style={{ display: "flex", fontSize: 26, color: "#13261c", lineHeight: 1.3, fontWeight: 700 }}>{one}</div>
          {quote && <div style={{ display: "flex", fontSize: 21, color: "#3d4f44", lineHeight: 1.35, marginTop: 12, borderLeft: `6px solid ${AMBER}`, paddingLeft: 16 }}>{quote}</div>}
        </div>
        <div style={{ display: "flex", gap: 16, padding: "0 56px", height: 92 }}>
          {stats.map((st) => (
            <div key={st.label} style={{ display: "flex", flexDirection: "column", background: "white", border: "2px solid #ece3d3", borderRadius: 14, padding: "10px 18px", flex: 1, height: 80, overflow: "hidden" }}>
              <div style={{ display: "flex", fontSize: 15, color: "#6b7a70", fontWeight: 700 }}>{st.label.toUpperCase()}</div>
              <div style={{ display: "flex", fontSize: 21, color: st.label === "Quality check" ? (share >= 0.7 ? GREEN : share >= 0.45 ? "#9a5b13" : "#b91c1c") : "#13261c", fontWeight: 700, marginTop: 4 }}>{st.value}</div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#f3e9d7", padding: "0 56px", height: 60, fontSize: 19, color: "#3d4f44" }}>
          <div style={{ display: "flex" }}>Argument · design · results · quality, checked against the paper</div>
          <div style={{ display: "flex", fontWeight: 800, color: GREEN }}>thetruescholars.com</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
  if (download) img.headers.set("content-disposition", `attachment; filename="${download}"`);
  return img;
}
