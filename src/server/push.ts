/**
 * Push notifications to the phone apps, through Firebase Cloud Messaging (which also delivers to
 * iPhones through Apple). Switched on by FIREBASE_SERVICE_ACCOUNT: the JSON key of a Firebase
 * service account. Without it, nothing is sent and nothing fails.
 */

import { createSign } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { pushDevices } from "@/db/schema";

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

function account(): ServiceAccount | null {
  try {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) return null;
    const j = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8")) as ServiceAccount;
    return j.project_id && j.client_email && j.private_key ? j : null;
  } catch {
    return null;
  }
}

export const pushOn = () => !!account();

let cached: { token: string; until: number } | null = null;

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

async function accessToken(sa: ServiceAccount) {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(sa.private_key.replace(/\\n/g, "\n"));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${b64url(sig)}` }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`firebase token ${res.status}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, until: Date.now() + j.expires_in * 1000 };
  return j.access_token;
}

export async function registerDevice(db: DB, userId: string, token: string, platform: string) {
  const t = token.trim().slice(0, 4096);
  if (t.length < 20) return;
  const p = platform === "ios" ? "ios" : "android";
  await db
    .insert(pushDevices)
    .values({ userId, token: t, platform: p })
    .onConflictDoUpdate({ target: pushDevices.token, set: { userId, platform: p, lastSeenAt: new Date() } });
}

export async function forgetDevice(db: DB, token: string) {
  await db.delete(pushDevices).where(eq(pushDevices.token, token));
}

/** Sends a notification to every phone the person has signed in on. Never throws. */
export async function sendPush(db: DB, userId: string, msg: { title: string; body?: string | null; link?: string | null }) {
  const sa = account();
  if (!sa) return;
  try {
    const devices = await db.select().from(pushDevices).where(eq(pushDevices.userId, userId));
    if (!devices.length) return;
    const token = await accessToken(sa);
    const dead: string[] = [];
    await Promise.all(
      devices.map(async (d) => {
        const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({
            message: {
              token: d.token,
              notification: { title: msg.title.slice(0, 120), body: (msg.body ?? "").slice(0, 300) },
              data: { link: msg.link ?? "/notifications" },
              android: { priority: "high", notification: { color: "#0f3d2a" } },
              apns: { payload: { aps: { sound: "default" } } },
            },
          }),
          signal: AbortSignal.timeout(15_000),
        }).catch(() => null);
        if (res && (res.status === 404 || res.status === 400)) {
          const text = await res.text().catch(() => "");
          if (/UNREGISTERED|INVALID_ARGUMENT|registration-token-not-registered/.test(text)) dead.push(d.token);
        }
      }),
    );
    if (dead.length) await db.delete(pushDevices).where(inArray(pushDevices.token, dead));
  } catch (err) {
    console.error("push", err);
  }
}
