import { redirect } from "next/navigation";
import { HowToVideo } from "@/components/HowToVideo";
import Link from "next/link";
import { getDb } from "@/db";
import { auth } from "@/auth";
import { UPGRADE_PATH } from "@/lib/statsCopy";
import { listSessions, maxDatasetMb } from "@/server/stats";
import { type Access, accessFor, timeLeft, trialDays } from "@/server/statsAccess";
import { ago } from "@/lib/time";
import { Icon } from "@/components/Icons";
import { SampleButton, UploadForm } from "@/components/stats/UploadForm";
import { UsageMeter } from "@/components/UsageMeter";
import { ANALYSTS } from "@/lib/statsAnalysts";
import { getXray } from "@/server/xray";

export const metadata = { title: "Statistics Assistant" };

const CAN_DO = [
  { title: "Describe", text: "Summary statistics, frequencies, codebooks and confidence intervals", cmds: ["summarize", "tabulate", "ci means"] },
  { title: "Compare", text: "t-tests with Levene's check and automatic Welch, ANOVA with Tukey or Games-Howell, effect sizes on every test", cmds: ["ttest", "oneway, tukey", "robvar"] },
  { title: "Repeated and paired", text: "Repeated-measures ANOVA with sphericity corrections, Friedman, McNemar and paired t-tests", cmds: ["rmanova", "friedman", "mcnemar"] },
  { title: "Associate", text: "Chi-square with Cramér's V (Fisher's exact when cells are small), correlations, partial correlations, Cohen's kappa", cmds: ["tab y x, chi2", "pcorr", "kap"] },
  { title: "Model", text: "Linear, hierarchical (R² change by block), logistic, probit and Poisson regression, with interactions and robust errors", cmds: ["regress", "nestreg:", "logistic"] },
  { title: "After the model", text: "Predicted values and probabilities, marginal effects, residual, multicollinearity and goodness-of-fit checks", cmds: ["margins", "estat vif", "estat gof"] },
  { title: "Survey design", text: "Weights plus clusters and strata (DHS, GLSS, MICS), with design-based standard errors and tests", cmds: ["svyset", "svy: regress", "svy: tab"] },
  { title: "Advanced models", text: "Panel fixed and random effects, multilevel, ordinal, multinomial, negative binomial and IV regression", cmds: ["xtreg, fe", "mixed", "ologit"] },
  { title: "Scales and survival", text: "Factor analysis with rotation, Cronbach's alpha, Kaplan–Meier curves, log-rank and Cox models", cmds: ["factor", "alpha", "stcox"] },
  { title: "Anything else", text: "No built-in command for it? The assistant writes a short Python analysis you read and approve, then runs it", cmds: ["quantile regression", "PCA", "k-means"] },
  { title: "Graph", text: "Histograms, bar charts, box plots, scatterplots with fitted lines, and margins plots", cmds: ["histogram", "graph bar", "marginsplot"] },
  { title: "Prepare data", text: "Recode, standardise, build indexes and quantile groups, dummy sets and random samples", cmds: ["egen", "xtile", "recode"] },
  { title: "No assumptions", text: "Mann-Whitney, Kruskal-Wallis with Dunn's comparisons, Wilcoxon signed-rank and Shapiro-Wilk tests", cmds: ["ranksum", "kwallis, dunn", "swilk"] },
];

const NEXT = "/tools/stats";

export default async function StatsHome({ searchParams }: { searchParams: Promise<{ replicate?: string }> }) {
  const user = (await auth())?.user;
  if (user && !user.verified) redirect("/confirm-email");
  const db = getDb();
  const access = user ? await accessFor(db, user) : null; // first visit starts the free trial
  const sessions = user ? await listSessions(db, user.id) : [];
  // arriving from Paper X-ray to rerun a paper's model on your own data
  const { replicate } = await searchParams;
  const rep = user && replicate ? await getXray(db, user.id, replicate) : null;
  const model = rep?.extras.method?.model ?? null;

  return (
    <div>
      <section className="relative overflow-hidden bg-green-deep text-white">
        <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:28px_28px]" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 lg:grid-cols-[1.05fr_1fr] lg:py-16">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber">
              <Icon name="chart" size={14} /> Statistics Assistant
            </span>
            <h1 className="mt-4 text-[38px] leading-[1.05] font-extrabold sm:text-[50px]">
              Ask your data.
              <br />
              <span className="text-amber">Get Stata‑grade answers.</span>
            </h1>
            <p className="mt-4 max-w-lg text-[17px] text-on-green-muted">
              Type a question in plain English or write Stata yourself. You see the exact commands, the full output as Stata prints it, an APA table ready for your report or paper, and a do-file that reproduces it all.
            </p>
            {!user && (
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link href={`/sign-up?next=${NEXT}`} className="btn-amber min-h-12 px-6 text-base">Start your free {trialDays()}-day trial</Link>
                <Link href={`/sign-in?next=${NEXT}`} className="font-bold text-white underline decoration-amber decoration-2 underline-offset-4">I have an account</Link>
                <span className="basis-full text-[13px] text-on-green-muted">No card needed. Full access for {trialDays()} days.</span>
              </div>
            )}
            {access && <AccessChip access={access} />}
            {access && access.kind !== "admin" && access.kind !== "ended" && <div className="mt-4 max-w-xs"><UsageMeter tool="stats" dark /></div>}
            <Link href="/tools/stats/which-test" className="mt-5 inline-flex items-center gap-2 font-bold text-white no-underline hover:text-amber">
              <Icon name="spark" size={15} className="text-amber" /> Not sure which test to use? Find out in 3 questions ›
            </Link>
            <div className="mt-6 flex flex-wrap gap-2 text-[13px] text-on-green-muted">
              {["Stata syntax", "APA 7 tables", "Word & Excel export", "Do-file included"].map((t) => (
                <span key={t} className="flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1"><Icon name="check" size={13} className="text-amber" /> {t}</span>
              ))}
            </div>
          </div>
          <Preview />
        </div>
      </section>

      <Analysts />

      <section className="mx-auto max-w-6xl px-5 py-10">
        {user && (
        <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr]">
          {access?.kind === "ended" ? (
            <TrialEnded />
          ) : (
          <div>
            <h2 className="text-2xl font-extrabold">Start a session</h2>
            <div className="mt-1 mb-4 text-ink-muted">
              Your file stays private to you and is never changed. No data yet? <SampleButton />
            </div>
            {rep && model && (
              <div className="mb-4 rounded-sm border-l-4 border-amber bg-amber-tint/50 px-4 py-3 text-[14.5px]">
                <div className="font-bold">Rerun a paper&apos;s model on your data</div>
                <p className="mt-0.5 text-ink-muted">{rep.title}: {model.method}. Upload your dataset and the setup starts filled in with their model; you match their variables to yours.</p>
              </div>
            )}
            <UploadForm maxMb={maxDatasetMb()} replicate={rep && model ? rep.id : undefined} />
            <p className="mt-3 flex items-start gap-2 text-[13px] text-ink-muted">
              <Icon name="lock" size={15} className="mt-0.5 flex-none" /> The assistant reads variable names, labels and summary numbers to plan your analysis. Individual rows never leave our engine.
            </p>
          </div>
          )}
          <div>
            <h2 className="text-2xl font-extrabold">Your sessions</h2>
            {sessions.length ? (
              <ul className="mt-4 space-y-2">
                {sessions.map((s) => (
                  <li key={s.id}>
                    <Link href={`/tools/stats/${s.id}`} className="group flex items-center gap-3 rounded-sm border border-line bg-white p-3.5 no-underline transition hover:border-green">
                      <span className="grid h-10 w-10 flex-none place-items-center rounded-[12px] bg-green-tint font-mono text-[11px] font-bold text-green uppercase">{s.fileName.split(".").pop()}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold text-ink">{s.title}</span>
                        <span className="block text-xs text-ink-muted">{s.nObs.toLocaleString()} obs × {s.nVars} vars · {ago(s.updatedAt)}</span>
                      </span>
                      <span className="text-xl text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-green">›</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 rounded-sm border border-dashed border-line p-6 text-center text-sm text-ink-muted">Your analysis sessions will appear here.</p>
            )}
          </div>
        </div>
        )}
        {!user && <TrialSteps />}

        <section className={`mt-14 grid items-center gap-6 lg:grid-cols-[1fr_1.4fr]`}>
          <div>
            <h2 className="text-2xl font-extrabold">See it in one minute</h2>
            <p className="mt-2 text-ink-muted">A short walkthrough of every step, from start to download.</p>
            <a href="/help" className="mt-3 inline-block text-sm font-bold text-green">All how-to videos →</a>
          </div>
          <HowToVideo id="stats" />
        </section>
        <h2 className="mt-14 text-2xl font-extrabold">What it runs</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CAN_DO.map((c) => (
            <div key={c.title} className="card p-5">
              <h3 className="text-lg font-bold">{c.title}</h3>
              <p className="mt-1 text-sm text-ink-muted">{c.text}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {c.cmds.map((x) => <code key={x} className="rounded-[6px] bg-[#0c1f16] px-2 py-0.5 font-mono text-[12px] text-[#cfe3d6]"><span className="text-amber">. </span>{x}</code>)}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-6 text-sm text-ink-muted">
          Results are computed by our own engine to Stata&apos;s conventions (the same formats, base levels, robust and clustered errors). Stata is a registered trademark of StataCorp LLC; this tool is not affiliated with StataCorp.
        </p>
      </section>
    </div>
  );
}

/** The custom analysts, shown before anyone uploads: each is a dedicated workflow for one kind of analysis. */
function Analysts() {
  return (
    <section className="border-b border-line bg-parchment">
      <div className="mx-auto max-w-6xl px-5 py-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[13px] font-bold tracking-[0.08em] text-amber-deep uppercase">Custom analysts</p>
            <h2 className="mt-1 text-2xl font-extrabold">Know which analysis you need? Use a dedicated analyst</h2>
            <p className="mt-1 max-w-2xl text-ink-muted">Each analyst follows one established workflow from start to write-up. You approve every step, and every number comes from the engine.</p>
          </div>
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ANALYSTS.map((a) => (
            <Link key={a.slug} href={`/tools/stats/analysts/${a.slug}`} className="group card flex flex-col p-5 no-underline transition hover:border-green">
              <span className="grid h-11 w-11 place-items-center rounded-[14px] bg-green text-amber">
                <Icon name="chart" size={20} />
              </span>
              <h3 className="mt-3 text-lg font-bold text-ink">{a.name}</h3>
              <p className="mt-1 flex-1 text-sm text-ink-muted">{a.short}</p>
              <span className="mt-4 text-sm font-bold text-green">See how it works ›</span>
            </Link>
          ))}
          <div className="flex flex-col justify-center rounded-md border border-dashed border-line p-5 text-sm text-ink-muted">
            <b className="text-ink">More analysts are on the way</b>
            <span className="mt-1">Each one built on an established workflow for its method.</span>
          </div>
        </div>
      </div>
    </section>
  );
}

/** A still life of the workspace: a question, its Stata output, and the APA table it becomes. */
function Preview() {
  const rows = [
    ["age", ".0738724", ".0381194", "1.94", "0.053"],
    ["urban", "6.616419", ".9759207", "6.78", "0.000"],
    ["_cons", "40.04162", "1.786148", "22.42", "0.000"],
  ];
  return (
    <div className="relative mx-auto w-full max-w-[520px]">
      <div className="mb-3 ml-auto w-fit max-w-[85%] rounded-[18px] rounded-br-[6px] bg-amber px-4 py-2.5 text-[14.5px] font-medium text-ink shadow-lg">
        Does living in a town predict higher well-being?
      </div>
      <div className="rounded-sm bg-[#0c1f16] p-4 shadow-2xl ring-1 ring-white/10">
        <div className="font-mono text-[12.5px]"><span className="text-amber">. </span><b>regress</b> wellbeing age i.urban</div>
        <pre className="mt-2 overflow-hidden font-mono text-[11.5px] leading-[1.5] text-[#8fbfa3]">
{`   wellbeing |  Coefficient  Std. err.      t    P>|t|
-------------+---------------------------------------
`}
          {rows.map((r) => (
            <span key={r[0]}>
              <span className="text-[#cfe3d6]">{r[0].padStart(12)}</span> | <span className="text-[#f7dcb3]">{r[1].padStart(10)}   {r[2].padStart(8)}  {r[3].padStart(6)}   {r[4]}</span>
              {"\n"}
            </span>
          ))}
        </pre>
      </div>
      <div className="apa relative z-10 -mt-5 ml-3 w-[66%] rotate-[-2deg] rounded-[4px] bg-white p-3 text-[11px] text-[#111] shadow-2xl sm:-ml-6">
        <div className="font-bold">Table 1</div>
        <div className="mb-1 italic">Linear regression predicting well-being</div>
        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 border-y border-black py-0.5"><span>Predictor</span><span>B</span><span>p</span></div>
        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3"><span>Age</span><span>0.07</span><span>.053</span></div>
        <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 border-b border-black pb-0.5"><span>Urban</span><span>6.62</span><span>&lt; .001</span></div>
      </div>
    </div>
  );
}

function AccessChip({ access }: { access: Access }) {
  const [text, tone] =
    access.kind === "admin"
      ? ["Admin · unlimited access", "bg-white/10 text-white"]
      : access.kind === "trial"
        ? [`Free trial · ${timeLeft(access.endsAt)} left`, "bg-amber text-ink"]
        : access.kind === "granted"
          ? [`Access until ${access.endsAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`, "bg-white/10 text-white"]
          : ["Free trial ended", "bg-white/10 text-amber"];
  return (
    <div className="mt-6">
      <span className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-bold ${tone}`}>
        <Icon name="clock" size={15} /> {text}
      </span>
    </div>
  );
}

function TrialEnded() {
  return (
    <div className="rounded-md border border-amber/40 bg-white p-6 sm:p-7">
      <span className="grid h-12 w-12 place-items-center rounded-[14px] bg-amber-tint text-amber-deep"><Icon name="clock" size={22} /></span>
      <h2 className="mt-4 text-2xl font-extrabold">Your free trial has ended</h2>
      <p className="mt-2 text-ink-muted">
        Thanks for trying the Statistics Assistant. Your sessions, tables and do-files are still here and you can download them any time. Upgrade to keep running analyses.
      </p>
      <Link href={UPGRADE_PATH} className="btn-amber mt-5">Upgrade</Link>
    </div>
  );
}

function TrialSteps() {
  const steps = [
    { n: "1", title: "Create a free account", text: "Takes a minute. No card, no commitment." },
    { n: "2", title: "Upload your data or use our sample", text: "Stata, SPSS, Excel or CSV. Your file stays private." },
    { n: "3", title: "Ask, run, export", text: `Two full days to run every analysis and download every table.` },
  ];
  return (
    <div className="rounded-md bg-white p-6 sm:p-8">
      <h2 className="text-2xl font-extrabold">Try it free for {trialDays()} days</h2>
      <div className="mt-5 grid gap-4 sm:grid-cols-3">
        {steps.map((s) => (
          <div key={s.n} className="flex gap-3">
            <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-green font-bold text-amber">{s.n}</span>
            <div>
              <div className="font-bold">{s.title}</div>
              <div className="text-sm text-ink-muted">{s.text}</div>
            </div>
          </div>
        ))}
      </div>
      <Link href={`/sign-up?next=${NEXT}`} className="btn-amber mt-6">Start your free trial</Link>
    </div>
  );
}
