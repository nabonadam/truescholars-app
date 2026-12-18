"use client";

import { useEffect, useState, useTransition } from "react";
import { connectBrowserAction } from "@/app/actions/connector";
import { Icon } from "../Icons";

/**
 * Hands this browser's Connector a token. The extension's script on this page answers "hello" when it
 * is installed and "connected" once it has stored the token; nothing else on the page sees it.
 */
export function ConnectBrowser() {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [state, setState] = useState<"idle" | "connected" | "error">("idle");
  const [busy, start] = useTransition();
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== window.location.origin) return;
      const d = e.data as { source?: string; type?: string };
      if (d?.source !== "tts-connector-ext") return;
      if (d.type === "hello") setInstalled(true);
      if (d.type === "connected") setState("connected");
    };
    window.addEventListener("message", on);
    window.postMessage({ source: "tts-connector-page", type: "ping" }, window.location.origin);
    const t = setTimeout(() => setInstalled((v) => v ?? false), 1500);
    return () => {
      window.removeEventListener("message", on);
      clearTimeout(t);
    };
  }, []);
  const browser = typeof navigator === "undefined" ? "Browser" : /Edg\//.test(navigator.userAgent) ? "Edge" : /Chrome\//.test(navigator.userAgent) ? "Chrome" : "Browser";
  const os = typeof navigator === "undefined" ? "" : /Windows/.test(navigator.userAgent) ? "Windows" : /Mac OS/.test(navigator.userAgent) ? "Mac" : /Linux/.test(navigator.userAgent) ? "Linux" : "";

  if (state === "connected")
    return (
      <div className="card p-6">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-green text-white"><Icon name="check" size={20} /></span>
          <div>
            <h2 className="text-xl font-extrabold">This browser is connected</h2>
            <p className="text-ink-muted">Open Google Scholar, search as usual, and use the Add buttons. You can close this tab.</p>
          </div>
        </div>
        <a href="https://scholar.google.com" target="_blank" rel="noreferrer" className="btn-primary mt-4 inline-flex">Open Google Scholar ↗</a>
      </div>
    );
  return (
    <div className="card p-6">
      <h2 className="text-xl font-extrabold">Connect this browser</h2>
      <p className="mt-1 text-ink-muted">This lets the Connector add papers to your Literature Retrieval searches. You can disconnect it any time in Settings.</p>
      {installed === false && <p className="mt-3 rounded-sm bg-amber-tint px-3 py-2 text-sm text-amber-deep">The Connector isn&apos;t installed in this browser yet. Install it first, then come back to this page.</p>}
      <button
        type="button"
        className="btn-primary mt-4"
        disabled={busy || installed === false}
        onClick={() =>
          start(async () => {
            const r = await connectBrowserAction(`${browser}${os ? ` on ${os}` : ""}`);
            if (!r.token) return setState("error");
            window.postMessage({ source: "tts-connector-page", type: "token", token: r.token }, window.location.origin);
            setTimeout(() => setState((s) => (s === "connected" ? s : "error")), 3000);
          })
        }
      >
        {busy ? "Connecting…" : "Connect this browser"}
      </button>
      {state === "error" && <p className="mt-2 text-sm text-red-700">The extension didn&apos;t answer. Reload this page and try again.</p>}
    </div>
  );
}
