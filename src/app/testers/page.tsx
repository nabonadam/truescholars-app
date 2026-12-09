import type { Metadata } from "next";
import { TesterForm } from "@/components/testers/TesterForm";
import { Icon } from "@/components/Icons";
import { LEVELS, STAGES } from "@/server/testers";

export const metadata: Metadata = {
  title: "Call for testers: Literature Review tool",
  description: "Writing a literature review? Test The True Scholars Literature Review tool free for a week and tell us what works.",
};

const STEPS = [
  ["Bring your papers", "Or let our Literature Retrieval tool find them for your research question."],
  ["Find the themes", "See what your papers agree on, where they differ and what's missing."],
  ["Check every source", "Each point links to the exact passage in the paper it came from."],
  ["Tell us", "What helped, and where you got stuck."],
] as const;

export default function TestersPage() {
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[1fr_1.1fr] lg:items-start lg:py-16">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-amber px-3 py-1 text-[13px] font-bold text-ink">5–8 spots</span>
            <h1 className="mt-4 text-[36px] leading-[1.05] font-extrabold sm:text-[46px]">
              Writing a literature review?
              <br />
              <span className="text-amber">Test our tool for free.</span>
            </h1>
            <p className="mt-4 max-w-xl text-lg text-on-green-muted">For your thesis, dissertation or research project. Try the Literature Review tool for a week and tell us honestly what works and what doesn&apos;t.</p>
            <ol className="mt-8 flex flex-col gap-3">
              {STEPS.map(([t, d], i) => (
                <li key={t} className="flex items-start gap-3">
                  <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-amber font-extrabold text-ink">{i + 1}</span>
                  <div><div className="font-bold">{t}</div><div className="text-[15px] text-on-green-muted">{d}</div></div>
                </li>
              ))}
            </ol>
            <div className="mt-8 flex flex-wrap gap-2 text-[14px] font-bold">
              {["One week free", "No card required", "No automatic charges"].map((c) => (
                <span key={c} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5"><Icon name="check" size={14} /> {c}</span>
              ))}
            </div>
          </div>
          <div className="text-ink">
            <TesterForm levels={LEVELS} stages={STAGES} />
          </div>
        </div>
      </div>
    </div>
  );
}
