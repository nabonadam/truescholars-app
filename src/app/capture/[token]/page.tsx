import { Capture } from "@/components/data/Capture";
import { Logo } from "@/components/Logo";
import { getDb } from "@/db";
import { projectByToken } from "@/server/paperData";

export const dynamic = "force-dynamic";
export const metadata = { title: "Photograph questionnaires · The True Scholars", robots: { index: false, follow: false } };

/** A helper's capture page: no account, upload only, no answers shown. */
export default async function HelperCapture({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await projectByToken(getDb(), token);
  return (
    <section className="min-h-screen bg-parchment px-4 py-5">
      <div className="mx-auto mb-4 flex max-w-md items-center justify-between">
        <Logo />
      </div>
      {!p || !p.approved ? (
        <p className="mx-auto max-w-md rounded-md bg-white p-5">This capture link isn&apos;t active. Ask the person who sent it for a new one.</p>
      ) : (
        <>
          <p className="mx-auto mb-4 max-w-md text-sm text-ink-muted">You&apos;ve been asked to photograph paper questionnaires. Take each page in order; they are saved as you go. You won&apos;t see anyone&apos;s answers here.</p>
          <Capture source={{ kind: "link", token }} title={p.title} />
        </>
      )}
    </section>
  );
}
