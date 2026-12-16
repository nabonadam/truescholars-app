/**
 * Keeps users' research out of HeyCatch. Autocapture records the text of what was clicked; on pages that
 * show someone's own data, transcripts, papers, messages or orders, that text can be their research,
 * so it is removed there (the click itself, and which button it was, are kept). Interview share links
 * carry a secret token in the path, so that part of any URL is replaced everywhere.
 */

type Event = { event: string; properties: Record<string, unknown>; [k: string]: unknown } | null;

// pages with a user's own content; the public tool pages (/tools/stats, /tools/stats/which-test,
// /tools/*/upgrade) and the marketplace listings stay as they are
const PRIVATE = /^\/(tools\/(lit|qual|stats|data|find|listen|map|xray)\/(?!upgrade\/?$|which-test\/?$|analysts\/)[^/]+|messages|orders\/|jobs\/[^/]+|disputes|s\/|admin|earnings|proposals|settings)/;
const SHARE_TOKEN = /\/s\/[^/?#\s"']+/g;
const TEXT_KEYS = new Set(["$el_text", "el_text", "text", "$el_value", "value", "aria-label", "attr__aria-label", "attr__title", "attr__placeholder", "attr__value", "attr__alt"]);

export function isPrivatePath(path: string) {
  return PRIVATE.test(path);
}

function scrub(value: unknown, dropText: boolean): unknown {
  if (typeof value === "string") {
    let v = value.replace(SHARE_TOKEN, "/s/[link]");
    // the elements chain is one string: `button.cls:text="…"nth-child="2"attr__aria-label="…"`
    if (dropText) v = v.replace(/(?<![\w-])(?:text|attr__(?:aria-label|title|placeholder|value|alt))="(?:[^"\\]|\\.)*"/g, "");
    return v;
  }
  if (Array.isArray(value)) return value.map((x) => scrub(x, dropText));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (dropText && TEXT_KEYS.has(k)) continue;
      out[k] = scrub(v, dropText);
    }
    return out;
  }
  return value;
}

export function scrubEvent(event: Event, path: string = typeof location === "undefined" ? "/" : location.pathname): Event {
  if (!event) return event;
  return { ...event, properties: scrub(event.properties ?? {}, isPrivatePath(path)) as Record<string, unknown> };
}
