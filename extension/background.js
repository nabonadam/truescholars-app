// The True Scholars Connector: talks to the True Scholars app for the page scripts and the popup.
// It only ever sends papers the person picked; it never visits or searches any site by itself.

const APP = "https://app.thetruescholars.com";

async function token() {
  const { token } = await chrome.storage.local.get("token");
  return token || null;
}

async function api(path, init = {}) {
  const t = await token();
  if (!t) return { error: "not-connected" };
  try {
    const res = await fetch(`${APP}${path}`, { ...init, headers: { ...(init.headers || {}), authorization: `Bearer ${t}`, "content-type": "application/json" } });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      await chrome.storage.local.remove("token");
      return { error: "not-connected" };
    }
    if (!res.ok) return { error: body.error || "Something went wrong. Try again." };
    return body;
  } catch {
    return { error: "Couldn't reach The True Scholars. Check your connection and try again." };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    switch (msg && msg.type) {
      case "saveToken": {
        // only the app's own connect page may hand over a token
        const from = sender.url || "";
        if (!from.startsWith(`${APP}/connector/connect`) || typeof msg.token !== "string" || !msg.token.startsWith("tsc_")) return reply({ ok: false });
        await chrome.storage.local.set({ token: msg.token });
        return reply({ ok: true });
      }
      case "me":
        return reply(await api("/api/ext/me"));
      case "add":
        return reply(await api("/api/ext/add", { method: "POST", body: JSON.stringify(msg.payload) }));
      case "connect":
        await chrome.tabs.create({ url: `${APP}/connector/connect` });
        return reply({ ok: true });
      case "open":
        if (typeof msg.url === "string" && msg.url.startsWith(`${APP}/`)) await chrome.tabs.create({ url: msg.url });
        return reply({ ok: true });
      case "disconnect":
        await chrome.storage.local.remove(["token", "searchId"]);
        return reply({ ok: true });
      case "getSearch": {
        const { searchId } = await chrome.storage.local.get("searchId");
        return reply({ searchId: searchId || null });
      }
      case "setSearch":
        await chrome.storage.local.set({ searchId: msg.searchId || null });
        return reply({ ok: true });
      default:
        return reply({ error: "unknown" });
    }
  })();
  return true; // answer asynchronously
});
