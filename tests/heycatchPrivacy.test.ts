import { describe, expect, it } from "vitest";
import { isPrivatePath, scrubEvent } from "@/lib/heycatchPrivacy";

describe("HeyCatch privacy filter", () => {
  it("treats a user's own tool pages as private, not the public ones", () => {
    expect(isPrivatePath("/tools/stats/abc123")).toBe(true);
    expect(isPrivatePath("/tools/qual/p1/responses")).toBe(true);
    expect(isPrivatePath("/messages")).toBe(true);
    expect(isPrivatePath("/s/tok")).toBe(true);
    expect(isPrivatePath("/tools/stats")).toBe(false);
    expect(isPrivatePath("/tools/stats/which-test")).toBe(false);
    expect(isPrivatePath("/tools/stats/analysts/ols")).toBe(false);
    expect(isPrivatePath("/tools/stats/abc123/ols")).toBe(true);
    expect(isPrivatePath("/tools/lit/upgrade")).toBe(false);
    expect(isPrivatePath("/services")).toBe(false);
  });

  it("drops clicked text on private pages but keeps the click", () => {
    const e = scrubEvent(
      {
        event: "$autocapture",
        properties: {
          $event_type: "click",
          $el_text: "Participant 4 said she cannot leave",
          $elements: [{ tag_name: "button", $el_text: "secret", attr__class: "btn", nth_child: 2 }],
          $elements_chain: 'button.btn:text="secret words"nth-child="2"attr__aria-label="Code: hardship"attr__class="btn"',
        },
      },
      "/tools/qual/p1/analyse",
    )!;
    expect(e.properties.$el_text).toBeUndefined();
    expect(e.properties.$event_type).toBe("click");
    expect(e.properties.$elements).toEqual([{ tag_name: "button", attr__class: "btn", nth_child: 2 }]);
    expect(e.properties.$elements_chain).toBe('button.btn:nth-child="2"attr__class="btn"');
  });

  it("keeps text on public pages and hides interview share tokens everywhere", () => {
    const e = scrubEvent({ event: "$pageview", properties: { $el_text: "Start free trial", $current_url: "https://app.thetruescholars.com/s/AbC_123-x?x=1", $referrer: "https://app.thetruescholars.com/s/AbC_123-x" } }, "/pricing")!;
    expect(e.properties.$el_text).toBe("Start free trial");
    expect(e.properties.$current_url).toBe("https://app.thetruescholars.com/s/[link]?x=1");
    expect(e.properties.$referrer).toBe("https://app.thetruescholars.com/s/[link]");
  });

  it("passes a dropped event through", () => {
    expect(scrubEvent(null, "/")).toBeNull();
  });
});
