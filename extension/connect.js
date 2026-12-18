// Runs only on https://app.thetruescholars.com/connector/connect.
// Says the Connector is installed, and stores the token the page creates when the person clicks Connect.

(function () {
  const origin = window.location.origin;
  const say = (type) => window.postMessage({ source: "tts-connector-ext", type }, origin);
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== origin) return;
    const d = e.data || {};
    if (d.source !== "tts-connector-page") return;
    if (d.type === "ping") say("hello");
    if (d.type === "token" && typeof d.token === "string") {
      chrome.runtime.sendMessage({ type: "saveToken", token: d.token }, (r) => {
        if (r && r.ok) say("connected");
      });
    }
  });
  say("hello");
  window.addEventListener("DOMContentLoaded", () => say("hello"));
})();
