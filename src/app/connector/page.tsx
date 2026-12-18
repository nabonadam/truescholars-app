import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/Icons";

export const metadata: Metadata = {
  title: "The True Scholars Connector",
  description: "A free browser extension: search Google Scholar as you normally do, and send the papers you pick to your Literature Retrieval search in one click.",
};

const STORE = process.env.NEXT_PUBLIC_CONNECTOR_URL;

const STEPS = [
  { icon: "download", title: "Install the Connector", text: "A free extension for Chrome and Edge." },
  { icon: "link", title: "Connect your account", text: "One click links this browser to your True Scholars account." },
  { icon: "search", title: "Search as you always do", text: "On Google Scholar, or on any journal's article page." },
  { icon: "plus", title: "Add what you pick", text: "Tick papers and send them to a search. We find each free copy and read it for you." },
] as const;

export default function ConnectorPage() {
  return (
    <div>
      <div className="bg-green-deep text-white">
        <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[13px] font-bold"><Icon name="plus" size={14} /> Free with Literature Retrieval</span>
          <h1 className="mt-3 text-[34px] leading-[1.05] font-extrabold sm:text-[46px]">
            Found it on Google Scholar?
            <br />
            <span className="text-amber">Add it in one click.</span>
          </h1>
          <p className="mt-3 max-w-2xl text-lg text-on-green-muted">The True Scholars Connector puts an Add button next to every result on Google Scholar and on journal pages. Pick the papers you want; we find their free full text, read them, and add them to your search with why each fits.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            {STORE ? (
              <a href={STORE} target="_blank" rel="noreferrer" className="btn-amber inline-flex">Add to Chrome, it&apos;s free</a>
            ) : (
              <span className="inline-flex items-center rounded-full bg-white/10 px-4 py-2 text-sm font-bold">Coming soon to the Chrome Web Store</span>
            )}
            <Link href="/connector/connect" className="inline-flex items-center rounded-full border border-white/40 px-4 py-2 text-sm font-bold text-white no-underline hover:bg-white/10">Already installed? Connect it</Link>
          </div>
        </div>
      </div>
      <section className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <div key={s.title} className="card p-5">
              <div className="flex items-center gap-2">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-green text-[13px] font-extrabold text-white">{i + 1}</span>
                <Icon name={s.icon} size={18} className="text-green" />
              </div>
              <h2 className="mt-3 font-extrabold">{s.title}</h2>
              <p className="mt-1 text-[14.5px] text-ink-muted">{s.text}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          <div className="card p-5">
            <h2 className="font-extrabold">What the Connector does, and doesn&apos;t</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[14.5px]">
              <li>You do the searching, in your own browser. The Connector never searches Google for you.</li>
              <li>It sends only the papers you choose to add: their title, link, authors line and snippet.</li>
              <li>It reads nothing else: not your history, other tabs, or your Google account.</li>
              <li>Only legal free copies are downloaded. A paper without one goes to our retrieval team.</li>
            </ul>
            <p className="mt-3 text-[13.5px] text-ink-muted">Details in our <Link href="/privacy" className="text-green underline">privacy policy</Link>.</p>
          </div>
          <div className="card p-5">
            <h2 className="font-extrabold">No extension? Import a file instead</h2>
            <p className="mt-2 text-[14.5px]">On Google Scholar, save papers to My library and export them (BibTeX), or export from Zotero or Mendeley (RIS or BibTeX). Then open your search in <Link href="/tools/find" className="font-bold text-green">Literature Retrieval</Link> and choose <b>Import references</b>.</p>
          </div>
        </div>
        {!STORE && (
          <details className="card mt-4 p-5 text-[14.5px]">
            <summary className="cursor-pointer font-extrabold">Testing before it&apos;s in the store</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Download <a href="/the-true-scholars-connector.zip" className="font-bold text-green">the Connector (zip)</a> and unzip it.</li>
              <li>In Chrome, open <code>chrome://extensions</code> (in Edge, <code>edge://extensions</code>) and switch on <b>Developer mode</b>.</li>
              <li>Choose <b>Load unpacked</b> and pick the unzipped folder.</li>
              <li>Click the Connector&apos;s icon in the toolbar and choose <b>Connect</b>.</li>
            </ol>
          </details>
        )}
      </section>
    </div>
  );
}
