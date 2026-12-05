import Link from "next/link";
import { notFound } from "next/navigation";
import { Workspace } from "@/components/data/Workspace";
import { Icon } from "@/components/Icons";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { projectSummary } from "@/server/paperData";
import { canUse, timeLeft, toolAccessFor } from "@/server/toolAccess";

export const dynamic = "force-dynamic";
export const metadata = { title: "Paper to Data" };

export default async function DataProject({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { tab } = await searchParams;
  const db = getDb();
  const s = await projectSummary(db, user.id, id).catch(() => null);
  if (!s) notFound();
  const access = await toolAccessFor(db, "data", user);
  const p = s.project;
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-6xl px-4 pt-6 pb-5 sm:px-6">
          <Link href="/tools/data" className="text-sm font-bold text-on-green-muted no-underline hover:text-white">‹ Paper to Data</Link>
          <h1 className="mt-2 text-[26px] leading-tight font-extrabold sm:text-[30px]">{p.title}</h1>
          <p className="mt-1 text-sm text-on-green-muted">
            {p.codebookApproved ? `${p.codebook.length} questions · ${p.pagesPerForm} page${p.pagesPerForm === 1 ? "" : "s"} per form · ${s.sheets.length} form${s.sheets.length === 1 ? "" : "s"}` : "Setting up the codebook"}
            {access.kind === "trial" ? ` · Free trial: ${timeLeft(access.endsAt)} left` : access.kind === "ended" ? " · Trial ended" : ""}
          </p>
        </div>
      </div>
      {access.kind === "ended" && (
        <div className="border-b border-amber/40 bg-amber-tint">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 text-sm text-amber-deep sm:px-6">
            <Icon name="clock" size={16} /> Your free trial has ended. Your project is safe: you can check answers and download. Upgrade to read more forms.
            <Link href="/tools/data/upgrade" className="font-bold text-amber-deep underline">Upgrade</Link>
          </div>
        </div>
      )}
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <Workspace
          key={`${p.id}:${p.codebookApproved}`}
          canWork={canUse(access)}
          initialTab={tab}
          project={{ id: p.id, title: p.title, pagesPerForm: p.pagesPerForm, formKeys: p.formKeys, pendingKeys: p.pendingKeys, codebook: p.codebook, codebookStatus: p.codebookStatus, approved: p.codebookApproved, doubleCheck: p.doubleCheck, captureToken: p.captureToken }}
          audit={s.audit}
          auditSummary={s.auditSummary}
          sheets={s.sheets.map((x) => ({ id: x.id, n: x.n, status: x.status, error: x.error, pageKeys: x.pageKeys, values: x.values }))}
        />
      </div>
    </div>
  );
}
