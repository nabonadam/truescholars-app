import Link from "next/link";
import { notFound } from "next/navigation";
import { Capture } from "@/components/data/Capture";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { getProject } from "@/server/paperData";
import { canUse, toolAccessFor } from "@/server/toolAccess";

export const dynamic = "force-dynamic";
export const metadata = { title: "Capture forms · Paper to Data" };

/** Photographing forms on a phone, page by page. */
export default async function CapturePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const p = await getProject(db, user.id, id);
  if (!p) notFound();
  const ok = canUse(await toolAccessFor(db, "data", user));
  return (
    <section className="px-4 py-5">
      <div className="mx-auto mb-4 flex max-w-md items-center justify-between text-sm">
        <Link href={`/tools/data/${id}?tab=forms`} className="font-bold text-green no-underline">‹ Back to the project</Link>
        <Link href={`/tools/data/${id}?tab=check`} className="font-bold text-green no-underline">Check answers ›</Link>
      </div>
      {!p.codebookApproved ? (
        <p className="mx-auto max-w-md rounded-md bg-amber-tint p-5 text-amber-deep">Approve the codebook first, then come back here to photograph the forms.</p>
      ) : !ok ? (
        <p className="mx-auto max-w-md rounded-md bg-amber-tint p-5 text-amber-deep">Your free trial has ended. <Link href="/tools/data/upgrade" className="font-bold underline">Upgrade</Link> to add more forms.</p>
      ) : (
        <Capture source={{ kind: "owner", projectId: id }} title={p.title} />
      )}
    </section>
  );
}
