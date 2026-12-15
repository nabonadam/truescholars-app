import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { forgetDevice, registerDevice } from "@/server/push";

export const dynamic = "force-dynamic";

/** The phone app sends its push token here after the person allows notifications. */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { token?: string; platform?: string };
  if (!body.token) return NextResponse.json({ error: "No token." }, { status: 400 });
  await registerDevice(getDb(), session.user.id, String(body.token), String(body.platform ?? "android"));
  return NextResponse.json({ ok: true });
}

/** Called on sign-out, so a shared phone stops getting the previous person's notifications. */
export async function DELETE(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { token?: string };
  if (body.token) await forgetDevice(getDb(), String(body.token));
  return NextResponse.json({ ok: true });
}
