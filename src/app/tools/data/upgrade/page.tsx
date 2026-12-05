import Link from "next/link";
import { Icon } from "@/components/Icons";
import { DataUpgradeButton } from "@/components/data/NewProject";
import { PlanPicker } from "@/components/PlanPicker";
import { getDb } from "@/db";
import { isTestMode, paymentsOpen } from "@/lib/paystack";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { usdToGhs } from "@/server/fx";
import { requireUser } from "@/server/guards";
import { peekToolAccess, timeLeft } from "@/server/toolAccess";
import { UsageMeter } from "@/components/UsageMeter";

export const metadata = { title: "Upgrade Paper to Data" };
export const dynamic = "force-dynamic";

const FEATURES = [
  "Up to 800 pages read each month, as many projects as you need",
  "Codebooks built from your blank questionnaire, with codes, ranges and skip rules",
  "Every answer traced to its place on the paper; only doubtful ones need your check",
  "Optional double reading of every form, with disagreements flagged",
  "Downloads for Excel, Stata, SPSS and CSV, with variable and value labels",
];

export default async function Upgrade() {
  const user = await requireUser();
  const [[me], fx] = await Promise.all([getDb().select({ country: users.country }).from(users).where(eq(users.id, user.id)), usdToGhs(getDb())]);
  const { access, upgradeRequestedAt } = await peekToolAccess(getDb(), "data", user);
  const status =
    access.kind === "admin" ? "You have unlimited access as an admin." :
    access.kind === "trial" ? `You're on the free trial: ${timeLeft(access.endsAt)} left.` :
    access.kind === "granted" ? `You have access until ${access.endsAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}.` :
    access.kind === "new" ? "You haven't started your free trial yet." : "Your free trial has ended.";
  return (
    <section className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <Link href="/tools/data" className="text-sm font-bold text-green no-underline">‹ Paper to Data</Link>
      <div className="mt-4 grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        <div className="relative overflow-hidden rounded-lg bg-green-deep p-7 text-white sm:p-9">
          <div className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-amber/15" aria-hidden="true" />
          <span className="relative inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber"><Icon name="clipboard" size={14} /> Paper to Data Pro</span>
          <h1 className="relative mt-4 text-[34px] leading-tight font-extrabold sm:text-[40px]">Keep entering.<br /><span className="text-amber">Stop typing.</span></h1>
          <ul className="relative mt-6 space-y-2.5">
            {FEATURES.map((f) => (
              <li key={f} className="flex items-start gap-2.5 text-[15px] text-on-green-muted"><Icon name="check" size={18} className="mt-0.5 flex-none text-amber" /> {f}</li>
            ))}
          </ul>
        </div>
        <div className="card flex flex-col gap-4 p-7">
          <span className="eyebrow">Your access</span>
          <p className="text-lg font-bold">{status}</p>
          {(access.kind === "trial" || access.kind === "granted") && <UsageMeter tool="data" />}
          {access.kind === "admin" && <p className="rounded-sm bg-parchment p-2.5 text-[13px] text-ink-muted">Preview: this is what clients see. You don&apos;t need to pay.</p>}
          {(paymentsOpen() ? <PlanPicker tool="data" testMode={isTestMode()} usdToGhs={fx.rate} /> : <p className="rounded-sm bg-green-tint p-3 text-[14px] text-green"><b>Free trial period.</b> Paid plans open soon, so nobody can be charged yet. Need more time after your trial? Ask us below and we&apos;ll extend it.</p>)}
          {access.kind !== "admin" && (
            <details className="text-sm" open={!paymentsOpen()}>
              <summary className="cursor-pointer font-bold text-ink-muted">{paymentsOpen() ? "Ask us instead (pay by bank or invoice)" : "Ask us for more time"}</summary>
              <div className="mt-2"><DataUpgradeButton requested={!!upgradeRequestedAt} /></div>
            </details>
          )}
          {access.kind === "new" ? (
            <Link href="/tools/data" className="btn-primary">Start your free trial first</Link>
          ) : (
            <Link href="/tools/data" className="text-sm font-bold text-green">Back to your projects →</Link>
          )}
        </div>
      </div>
    </section>
  );
}
