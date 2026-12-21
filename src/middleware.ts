import { NextResponse, type NextRequest } from "next/server";

/**
 * Gives every browser a random device identifier (first-party, http-only cookie), used only to keep
 * free trials to one per person (see server/abuse.ts and the privacy policy).
 */
export function middleware(req: NextRequest) {
  const res = NextResponse.next();
  if (!req.cookies.get("tts_did")) {
    res.cookies.set("tts_did", crypto.randomUUID(), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 730 });
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon|icons|videos|blog-assets|.*\\.(?:png|jpg|jpeg|svg|webp|ico|mp4|zip|json|txt|xml)$).*)"],
};
