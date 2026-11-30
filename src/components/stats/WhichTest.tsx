"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icons";
import { next } from "@/lib/whichTest";

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }} className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-[12px] font-bold text-green hover:border-green">
      <Icon name={done ? "check" : "copy"} size={13} /> {done ? "Copied" : label}
    </button>
  );
}

/** Answer a few questions about your study; get the test, the command and what to check. */
export function WhichTest({ signedIn }: { signedIn: boolean }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [trail, setTrail] = useState<{ q: string; qid: string; a: string }[]>([]);
  const step = next(answers);

  const choose = (qid: string, qtext: string, id: string, label: string) => {
    setAnswers((a) => ({ ...a, [qid]: id }));
    setTrail((t) => [...t, { q: qtext, qid, a: label }]);
  };
  const back = (i: number) => {
    const keep = trail.slice(0, i);
    setTrail(keep);
    setAnswers(Object.fromEntries(keep.map((t) => [t.qid, answers[t.qid]])));
  };

  return (
    <div className="mx-auto max-w-3xl">
      {trail.length > 0 && (
        <ol className="mb-5 space-y-2">
          {trail.map((t, i) => (
            <li key={t.qid} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-line bg-white px-4 py-2.5 text-sm">
              <span className="text-ink-muted">{t.q}</span>
              <span className="font-bold">{t.a}</span>
              <button type="button" onClick={() => back(i)} className="ml-auto text-[13px] font-bold text-green underline decoration-green/30 underline-offset-2 hover:decoration-green">Change</button>
            </li>
          ))}
        </ol>
      )}

      {"question" in step ? (
        <div className="rounded-[20px] border border-line bg-white p-5 sm:p-7">
          <p className="text-[13px] font-bold tracking-wide text-amber-deep uppercase">Question {trail.length + 1}</p>
          <h2 className="mt-1 text-[24px] leading-tight font-extrabold sm:text-[28px]">{step.question.text}</h2>
          {step.question.help && <p className="mt-1 text-ink-muted">{step.question.help}</p>}
          <div className="mt-5 grid gap-2.5">
            {step.question.choices.map((c) => (
              <button key={c.id} type="button" onClick={() => choose(step.question.id, step.question.text, c.id, c.label)} className="group flex items-center gap-3 rounded-sm border border-line bg-white p-4 text-left transition hover:border-green hover:bg-green-tint">
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-ink">{c.label}</span>
                  {c.hint && <span className="block text-[13.5px] text-ink-muted">{c.hint}</span>}
                </span>
                <span className="text-xl text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-green">›</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Result test={step.test} signedIn={signedIn} onRestart={() => { setAnswers({}); setTrail([]); }} />
      )}
    </div>
  );
}

function Result({ test, signedIn, onRestart }: { test: ReturnType<typeof next> extends infer R ? (R extends { test: infer T } ? T : never) : never; signedIn: boolean; onRestart: () => void }) {
  return (
    <div className="overflow-hidden rounded-[20px] border border-green/30 bg-white">
      <div className="bg-green-deep p-5 text-white sm:p-7">
        <p className="text-[13px] font-bold tracking-wide text-amber uppercase">Use this test</p>
        <h2 className="mt-1 text-[28px] leading-tight font-extrabold sm:text-[34px]">{test.name}</h2>
        <p className="mt-2 text-[16.5px] text-on-green-muted">{test.why}</p>
      </div>
      <div className="grid gap-5 p-5 sm:p-7">
        <div>
          <p className="text-sm font-bold">Ask the Statistics Assistant in plain English</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-sm bg-green-tint px-3.5 py-2.5">
            <span className="min-w-0 flex-1 text-[15px]">“{test.ask}”</span>
            <Copy text={test.ask} label="Copy" />
          </div>
        </div>
        <div>
          <p className="text-sm font-bold">Or type the command yourself</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-sm bg-ink px-3.5 py-2.5 font-mono text-[14px] text-white">
            <span className="min-w-0 flex-1">. {test.command}</span>
            <Copy text={test.command} label="Copy" />
          </div>
          <p className="mt-1 text-[12.5px] text-ink-muted">Replace the placeholder names with your own variable names.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-sm font-bold">Effect size to report</p>
            <p className="mt-1 text-[15px] text-ink-muted">{test.effect}</p>
          </div>
          <div>
            <p className="text-sm font-bold">What to check</p>
            <ul className="mt-1 space-y-1 text-[15px] text-ink-muted">
              {test.checks.map((c) => <li key={c} className="flex gap-2"><Icon name="check" size={15} className="mt-1 flex-none text-green" />{c}</li>)}
            </ul>
          </div>
        </div>
        {test.alternative && (
          <div className="rounded-sm border-l-4 border-amber bg-amber-tint/50 px-4 py-3 text-[15px]">
            <b>Use the {test.alternative.name} instead</b> if {test.alternative.when}: <code className="font-mono text-[13.5px]">{test.alternative.command}</code>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
          <Link href={signedIn ? "/tools/stats" : "/sign-up?next=/tools/stats"} className="btn-amber min-h-11 px-5">{signedIn ? "Run it on your data" : "Run it on your data, free for 2 days"}</Link>
          {test.guide && <a href={test.guide.href} className="font-bold text-green underline decoration-green/30 underline-offset-2 hover:decoration-green">{test.guide.title}</a>}
          <button type="button" onClick={onRestart} className="ml-auto inline-flex items-center gap-1.5 text-sm font-bold text-ink-muted hover:text-ink"><Icon name="undo" size={14} /> Start again</button>
        </div>
      </div>
    </div>
  );
}
