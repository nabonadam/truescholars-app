"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { importReferencesAction } from "@/app/actions/connector";
import { Icon } from "../Icons";

/** Bring papers you found yourself: the Connector on Google Scholar, or a reference file. */
export function AddYourOwn({ projectId, onAdded }: { projectId: string; onAdded: () => Promise<void> }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="card grid gap-5 p-5 md:grid-cols-2">
      <div>
        <h3 className="flex items-center gap-2 font-extrabold"><Icon name="plus" size={16} className="text-green" /> Found papers on Google Scholar?</h3>
        <p className="mt-1 text-[14px] text-ink-muted">With the free <b>True Scholars Connector</b>, an Add button appears next to every Google Scholar result. Tick the ones you want and they come straight into this search.</p>
        <Link href="/connector" className="mt-2 inline-block text-sm font-bold text-green">Get the Connector →</Link>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = input.current?.files?.[0];
          if (!f) return setMsg({ error: "Choose a .ris or .bib file first." });
          const fd = new FormData();
          fd.set("file", f);
          start(async () => {
            setMsg(null);
            const r = await importReferencesAction(projectId, fd);
            setMsg(r);
            if (r.ok) {
              if (input.current) input.current.value = "";
              await onAdded();
            }
          });
        }}
      >
        <h3 className="flex items-center gap-2 font-extrabold"><Icon name="upload" size={16} className="text-green" /> Import references</h3>
        <p className="mt-1 text-[14px] text-ink-muted">A file exported from Google Scholar (My library → Export → BibTeX), Zotero, Mendeley or EndNote (.bib or .ris). Up to 300 papers.</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input ref={input} type="file" accept=".ris,.bib,.bibtex,.txt" className="text-sm" aria-label="Reference file" onChange={() => setMsg(null)} />
          <button className="btn-primary min-h-10 px-4 text-sm" disabled={busy}>{busy ? "Importing…" : "Import"}</button>
        </div>
        {msg?.error && <p className="mt-2 text-sm text-red-700">{msg.error}</p>}
        {msg?.ok && <p className="mt-2 text-sm text-green">{msg.ok}</p>}
      </form>
    </div>
  );
}
