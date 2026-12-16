"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { listenUpgradeAction } from "@/app/actions/listen";
import { Icon } from "../Icons";

export function Upload({ endpoint = "/api/listen/upload", to = "/tools/listen", title = "Drop an article PDF here, or choose one" }: { endpoint?: string; to?: string; title?: string } = {}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (f: File | undefined) => {
    if (!f) return;
    if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) return setError("Choose a PDF file.");
    if (f.size > 40 * 1024 * 1024) return setError("That PDF is larger than 40 MB.");
    setBusy(true);
    setError(null);
    const res = await fetch(endpoint, { method: "POST", body: f, headers: { "content-type": "application/pdf", "x-file-name": encodeURIComponent(f.name) } });
    const j = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!res.ok || !j.id) {
      setBusy(false);
      return setError(j.error ?? "The upload failed. Please try again.");
    }
    router.push(`${to}/${j.id}`);
  };
  return (
    <div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void send(e.dataTransfer.files[0]);
        }}
        disabled={busy}
        className={`flex w-full flex-col items-center gap-2 rounded-md border-2 border-dashed px-6 py-10 text-center transition-colors ${over ? "border-green bg-green-tint" : "border-line bg-white hover:border-green"}`}
      >
        <span className="grid h-12 w-12 place-items-center rounded-full bg-green text-white">{busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Icon name="upload" size={22} />}</span>
        <span className="text-lg font-bold">{busy ? "Uploading…" : title}</span>
        <span className="text-sm text-ink-muted">Journal articles, theses, preprints, reports. Up to 40 MB, with selectable text.</span>
      </button>
      <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => void send(e.target.files?.[0])} />
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}

export function ListenUpgradeButton({ requested }: { requested: boolean }) {
  const [sent, setSent] = useState(requested);
  const [busy, setBusy] = useState(false);
  if (sent)
    return (
      <div className="flex items-start gap-3 rounded-sm bg-green-tint p-4 text-green">
        <Icon name="check" size={20} className="mt-0.5 flex-none" />
        <p className="text-[15px]"><b>Request sent.</b> We&apos;ll get back to you by email, usually within a day.</p>
      </div>
    );
  return (
    <button disabled={busy} onClick={async () => { setBusy(true); await listenUpgradeAction(); setSent(true); }} className="btn-amber w-full sm:w-auto">
      {busy ? "Sending…" : "Request upgrade"}
    </button>
  );
}
