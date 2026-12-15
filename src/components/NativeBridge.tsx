"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Inside the iPhone and Android apps (Capacitor), the website talks to the phone through
 * window.Capacitor. Outside the apps this does nothing.
 */
type Listener = { remove: () => void };
type Plugins = {
  FirebaseMessaging?: {
    checkPermissions: () => Promise<{ receive: string }>;
    requestPermissions: () => Promise<{ receive: string }>;
    getToken: () => Promise<{ token: string }>;
    addListener: (e: string, fn: (x: never) => void) => Promise<Listener>;
  };
  PushNotifications?: {
    checkPermissions: () => Promise<{ receive: string }>;
    requestPermissions: () => Promise<{ receive: string }>;
    register: () => Promise<void>;
    addListener: (e: string, fn: (x: never) => void) => Promise<Listener>;
  };
  App?: { addListener: (e: string, fn: (x: { canGoBack: boolean }) => void) => Promise<Listener>; exitApp: () => Promise<void> };
  Filesystem?: { writeFile: (o: { path: string; data: string; directory: string; recursive?: boolean }) => Promise<{ uri: string }> };
  Share?: { share: (o: { title?: string; url?: string; dialogTitle?: string }) => Promise<unknown> };
};
type Cap = { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins: Plugins };
const cap = () => (typeof window === "undefined" ? undefined : (window as unknown as { Capacitor?: Cap }).Capacitor);
const native = () => !!cap()?.isNativePlatform?.();

const TOKEN_KEY = "ts.pushToken";

async function saveFile(url: string) {
  const c = cap();
  const fs = c?.Plugins.Filesystem;
  const share = c?.Plugins.Share;
  if (!fs || !share) return false;
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    alert(res.status === 404 ? "That file isn't ready yet." : "The download failed. Please try again.");
    return true;
  }
  const disp = res.headers.get("content-disposition") ?? "";
  const name = (decodeURIComponent(disp.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1] ?? "") || url.split("/").pop()?.split("?")[0] || "download").replace(/[\\/:*?"<>|]+/g, " ");
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const { uri } = await fs.writeFile({ path: `downloads/${name}`, data: btoa(bin), directory: "CACHE", recursive: true });
  await share.share({ title: name, url: uri, dialogTitle: "Save or share" });
  return true;
}

export function NativeBridge({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();

  // notifications: ask once signed in, send the token, open the right page when one is tapped
  useEffect(() => {
    if (!native()) return;
    const fcm = cap()?.Plugins.FirebaseMessaging;
    if (!fcm) return;
    const subs: Promise<Listener>[] = [];
    const send = (token: string) => {
      if (!token || localStorage.getItem(TOKEN_KEY) === token) return;
      localStorage.setItem(TOKEN_KEY, token);
      void fetch("/api/push/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, platform: cap()?.getPlatform?.() ?? "android" }) });
    };
    if (!signedIn) {
      const old = localStorage.getItem(TOKEN_KEY);
      if (old) {
        void fetch("/api/push/register", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: old }) });
        localStorage.removeItem(TOKEN_KEY);
      }
      return;
    }
    subs.push(fcm.addListener("tokenReceived", (t: never) => send((t as { token: string }).token)));
    subs.push(
      fcm.addListener("notificationActionPerformed", (a: never) => {
        const data = (a as { notification?: { data?: { link?: string } } }).notification?.data;
        if (data?.link && data.link.startsWith("/")) router.push(data.link);
      }),
    );
    void (async () => {
      try {
        let p = await fcm.checkPermissions();
        if (p.receive === "prompt" || p.receive === "prompt-with-rationale") p = await fcm.requestPermissions();
        if (p.receive === "granted") send((await fcm.getToken()).token);
      } catch {
        /* notifications not set up on this build */
      }
    })();
    return () => void subs.forEach((s) => void s.then((l) => l.remove()));
  }, [signedIn, router]);

  // Android back button: back a page, or leave the app from the first page
  useEffect(() => {
    if (!native()) return;
    const app = cap()?.Plugins.App;
    if (!app) return;
    const sub = app.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack || window.history.length > 1) window.history.back();
      else void app.exitApp();
    });
    return () => void sub.then((l) => l.remove());
  }, []);

  // downloads: apps can't save files like a browser, so files go through the phone's share sheet
  useEffect(() => {
    if (!native()) return;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest("a");
      if (!a || !a.href) return;
      const url = new URL(a.href, window.location.href);
      const isFile = a.hasAttribute("download") || (url.origin === window.location.origin && url.pathname.startsWith("/api/") && !/\/audio\//.test(url.pathname));
      if (!isFile) return;
      e.preventDefault();
      void saveFile(url.toString()).catch(() => alert("The download failed. Please try again."));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return null;
}
