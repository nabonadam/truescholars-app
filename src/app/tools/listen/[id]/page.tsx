import Link from "next/link";
import { notFound } from "next/navigation";
import { Player } from "@/components/listen/Player";
import { Icon } from "@/components/Icons";
import { XrayButton } from "@/components/xray/XrayButton";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { getDoc, listChunks, listNotes, voices } from "@/server/listen";
import { timeLeft, toolAccessFor } from "@/server/toolAccess";

export const dynamic = "force-dynamic";
export const metadata = { title: "Article Reader" };

export default async function ListenArticle({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const doc = await getDoc(db, user.id, id);
  if (!doc) notFound();
  const [paper, summary, notes, access] = await Promise.all([listChunks(db, id, "paper"), listChunks(db, id, "summary"), listNotes(db, id), toolAccessFor(db, "listen", user)]);
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-6xl px-4 pt-6 pb-5 sm:px-6">
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <Link href="/tools/listen" className="font-bold text-on-green-muted no-underline hover:text-white">‹ Your library</Link>
            {doc.pdfKey && <XrayButton source="listen" paperId={doc.id} label="X-ray this paper" className="inline-flex items-center gap-1 font-bold text-amber" />}
          </div>
          <h1 className="mt-2 text-[22px] leading-tight font-extrabold sm:text-[28px]">{doc.title}</h1>
          <p className="mt-1 text-sm text-on-green-muted">
            {[doc.authors, doc.year, doc.pages ? `${doc.pages} pages` : null].filter(Boolean).join(" · ")}
            {access.kind === "trial" ? ` · Free trial: ${timeLeft(access.endsAt)} left` : ""}
          </p>
        </div>
      </div>
      {access.kind === "ended" && (
        <div className="border-b border-amber/40 bg-amber-tint">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 text-sm text-amber-deep sm:px-6">
            <Icon name="clock" size={16} /> Your free trial has ended. Audio already made still plays. Upgrade to keep listening.
            <Link href="/tools/listen/upgrade" className="font-bold text-amber-deep underline">Upgrade</Link>
          </div>
        </div>
      )}
      <section className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <Player initial={{ doc, paper, summary, notes }} voices={voices()} />
      </section>
    </div>
  );
}
