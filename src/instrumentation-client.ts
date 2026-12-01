// HeyCatch product analytics: pageviews, clicks and route changes are captured automatically from here.
// Next.js runs this file in the browser before the app hydrates, on every page.
import { analytics } from "@heycatch/sdk";
import { scrubEvent } from "@/lib/heycatchPrivacy";

analytics.init({
  projectKey: "hck_pk_HQolEhYofN6D9ZMz7lMlL5HJkCnaQxRb",
  install: { framework: "nextjs", frameworkVersion: "15", agent: "claude-code" },
  // research content (data, transcripts, papers, messages) never leaves the browser as click text
  beforeSend: scrubEvent,
});
