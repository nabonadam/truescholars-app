import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Privacy policy", description: "How The True Scholars collects, uses and protects your information, in the app, the phone apps and the Connector browser extension." };

const UPDATED = "21 December 2026";

function H({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mt-8 scroll-mt-6 text-xl font-extrabold">
      {children}
    </h2>
  );
}

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 text-[15.5px] leading-relaxed sm:px-6">
      <h1 className="text-[34px] leading-tight font-extrabold">Privacy policy</h1>
      <p className="mt-1 text-sm text-ink-muted">Last updated {UPDATED}</p>
      <p className="mt-4">
        This policy explains what information The True Scholars (&ldquo;we&rdquo;) collects when you use our web app at app.thetruescholars.com, our phone apps and the True Scholars Connector browser extension, what we do with it, and the choices you have. Questions:{" "}
        <a href="mailto:hello@thetruescholars.com" className="font-bold text-green">hello@thetruescholars.com</a>.
      </p>

      <H id="collect">What we collect</H>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">
        <li><b>Your account:</b> your name, email address and password (stored only as a secure hash), or your Google account&apos;s name, email and photo if you sign in with Google. Your country and, for experts, your public profile.</li>
        <li><b>What you put into the tools:</b> research questions, papers and files you upload or add, datasets, interview audio and transcripts, notes, and what the tools produce from them (summaries, breakdowns, audio, analyses).</li>
        <li><b>Marketplace activity:</b> jobs, proposals, orders, messages and files exchanged with experts or clients.</li>
        <li><b>Payments:</b> handled by our payment provider, Paystack. We receive the amount, status and a reference; we never see or store your card or bank details.</li>
        <li><b>Usage:</b> pages and features you use, basic device and browser information, and errors, so we can keep the service working and improve it.</li>
        <li><b>Fair use of free trials:</b> a random device identifier stored in a cookie, a scrambled (hashed) form of your IP address, and your email address in a standard form. We use these only to keep free trials to one per person and to stop fake sign-ups.</li>
        <li><b>Phone apps:</b> a notification token if you allow notifications.</li>
      </ul>

      <H id="connector">The True Scholars Connector (browser extension)</H>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">
        <li>The Connector works only when you use it. On Google Scholar it adds buttons to the results page you are viewing; it never runs searches or opens pages by itself.</li>
        <li>When you choose to add papers, it sends us only those papers&apos; details as shown on the page: title, link, authors line, snippet, citation count and any PDF link. When you click &ldquo;Add this article&rdquo; on a journal page, it reads that page&apos;s published citation details (title, DOI, authors, journal, date, abstract, PDF link).</li>
        <li>It does not read your browsing history, other tabs, form fields, passwords or your Google account, and it does not track the pages you visit.</li>
        <li>To link it to your account, it stores a connection token in your browser. We keep only a scrambled (hashed) copy. You can disconnect any browser in Settings or from the extension.</li>
        <li>We use what the Connector sends only to add those papers to your search, as described below. We do not sell it or use it for advertising.</li>
      </ul>

      <H id="use">How we use it</H>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">
        <li>To provide the tools and the marketplace: running your searches, finding and downloading legally free copies of papers, reading and analysing material you give us, producing audio, and delivering messages and orders.</li>
        <li>To keep accounts secure, prevent abuse and fraud, and meet legal duties.</li>
        <li>To send emails about your account, orders and messages (you can turn notification emails off in Settings).</li>
        <li>To understand how the service is used and improve it.</li>
      </ul>
      <p className="mt-2">We do not sell your personal information, and we do not use your research material or files to train AI models.</p>

      <H id="share">Who processes it for us</H>
      <p className="mt-2">We use trusted providers who process data on our behalf, only to run the service:</p>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">
        <li><b>Render</b> (hosting and database) and <b>Cloudflare R2</b> (file storage).</li>
        <li><b>Anthropic</b> (AI that reads papers, writes breakdowns and answers within the tools). Material you give a tool is sent to it to produce that tool&apos;s result.</li>
        <li><b>ElevenLabs</b> and <b>Microsoft Azure</b> (text-to-speech in the Article Reader), and <b>Deepgram</b> (transcribing interview audio).</li>
        <li><b>Resend</b> (email), <b>Google Firebase</b> (phone notifications) and <b>Paystack</b> (payments).</li>
        <li><b>Google</b> (sign in with Google, and advertising measurement on our website) and <b>heycatch</b> (product analytics). Pages that hold your research material are kept out of analytics.</li>
        <li>Scholarly databases (OpenAlex, Europe PMC, Unpaywall, Crossref and others) receive search terms and paper identifiers, not your personal details.</li>
      </ul>
      <p className="mt-2">When you hire an expert or work as one, the other party sees what you share in that job. We may disclose information if the law requires it or to protect people&apos;s safety and our rights.</p>

      <H id="keep">How long we keep it, and your choices</H>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">
        <li>We keep your information while your account is open. You can delete searches, files and other items in the tools at any time.</li>
        <li>You can delete your account in <Link href="/settings#delete" className="font-bold text-green">Settings</Link> (or at <Link href="/delete-account" className="font-bold text-green">/delete-account</Link>). This deletes your account and your data, except records we must keep for open orders, payments, or legal and tax reasons.</li>
        <li>You can ask us for a copy of your information, or to correct it, by emailing <a href="mailto:hello@thetruescholars.com" className="font-bold text-green">hello@thetruescholars.com</a>. Depending on where you live, you may have further rights under your local law, and we will honour them.</li>
      </ul>

      <H id="security">Security and transfers</H>
      <p className="mt-2">Information is encrypted in transit, passwords are hashed, and access is limited to what is needed to run the service. Our providers may process data in countries other than yours, including the United States, under their own safeguards.</p>

      <H id="children">Children</H>
      <p className="mt-2">The True Scholars is for university students, researchers and professionals. It is not directed at children under 13, and we do not knowingly collect their information.</p>

      <H id="changes">Changes</H>
      <p className="mt-2">If we change this policy we will update the date above, and tell you by email or in the app when the change is significant.</p>
    </article>
  );
}
