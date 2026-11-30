import Link from "next/link";
import { auth } from "@/auth";
import { Icon } from "@/components/Icons";
import { WhichTest } from "@/components/stats/WhichTest";

export const metadata = {
  title: "Which statistical test should I use?",
  description: "Answer a few questions about your study and get the right statistical test, the command to run it, the effect size to report and what to check. Free.",
};

export default async function WhichTestPage() {
  const user = (await auth())?.user;
  return (
    <div>
      <section className="relative overflow-hidden bg-green-deep text-white">
        <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:28px_28px]" />
        <div className="relative mx-auto max-w-3xl px-5 py-10 sm:py-14">
          <Link href="/tools/stats" className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber no-underline">
            <Icon name="chart" size={14} /> Statistics Assistant
          </Link>
          <h1 className="mt-4 text-[34px] leading-[1.08] font-extrabold sm:text-[46px]">Which statistical test should I use?</h1>
          <p className="mt-3 max-w-xl text-[17px] text-on-green-muted">Answer two or three questions about your study. You get the test, the effect size to report, what to check, and the exact request to run it on your data.</p>
        </div>
      </section>
      <section className="px-5 py-8 sm:py-10">
        <WhichTest signedIn={!!user} />
        <p className="mx-auto mt-8 max-w-3xl text-center text-[13px] text-ink-muted">A guide, not a rule. If your design is unusual, describe it to the Statistics Assistant in plain English and it will suggest an approach.</p>
      </section>
    </div>
  );
}
