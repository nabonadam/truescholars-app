// The True Scholars Connector on Google Scholar.
// Adds a tick box and an "Add" button to each result on the page the person is looking at, and a small
// bar to send what they picked to one of their searches. It reads only the results already on screen,
// only when the person clicks, and it never loads other Scholar pages or runs searches.

(function () {
  if (window.__ttsConnector) return;
  window.__ttsConnector = true;

  const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");

  /** One result as the person sees it: title, link, authors line, snippet, PDF link and citation count. */
  function readResult(el) {
    const head = el.querySelector(".gs_rt");
    if (!head) return null;
    const link = head.querySelector("a[href]");
    const title = text(link || head).replace(/^\[(PDF|HTML|BOOK|B|CITATION|C)\]\s*/i, "");
    if (title.length < 5) return null;
    const pdf = el.querySelector(".gs_or_ggsm a[href], .gs_ggs a[href]");
    let citedBy;
    for (const a of el.querySelectorAll(".gs_fl a")) {
      const m = text(a).match(/(\d[\d,.\s]*)\s*$/);
      if (/cites=/.test(a.getAttribute("href") || "") && m) citedBy = Number(m[1].replace(/[^\d]/g, ""));
    }
    return {
      title,
      url: link ? link.href : undefined,
      pdfUrl: pdf ? pdf.href : undefined,
      byline: text(el.querySelector(".gs_a")) || undefined,
      snippet: text(el.querySelector(".gs_rs")) || undefined,
      citedBy,
    };
  }
  if (globalThis.__TTS_TEST) globalThis.__ttsRead = readResult;

  const send = (msg) => new Promise((ok) => chrome.runtime.sendMessage(msg, (r) => ok(r || {})));
  const el = (tag, attrs = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const k of [].concat(kids)) n.append(k);
    return n;
  };

  const results = () => [...document.querySelectorAll(".gs_r.gs_or[data-cid], .gs_r.gs_or")].filter((r) => r.querySelector(".gs_rt"));
  if (!results().length) return;

  // ───── the bar ─────
  const state = { connected: false, searches: [], searchId: null, busy: false };
  const status = el("div", { class: "tts-status", role: "status", "aria-live": "polite" });
  const select = el("select", { class: "tts-select", "aria-label": "Send to which search" });
  const question = el("input", { class: "tts-question", type: "text", placeholder: "Your research question, in a full sentence", "aria-label": "Research question for the new search", maxlength: "1500" });
  const addBtn = el("button", { class: "tts-btn tts-primary", type: "button", onclick: () => addPicked() }, "Add selected");
  const allBtn = el("button", { class: "tts-btn", type: "button", onclick: () => toggleAll() }, "Select all on this page");
  const body = el("div", { class: "tts-body" });
  const bar = el("div", { class: "tts-bar", role: "region", "aria-label": "The True Scholars Connector" }, [
    el("div", { class: "tts-head" }, [el("span", { class: "tts-logo", "aria-hidden": "true" }), el("b", {}, "The True Scholars"), el("button", { class: "tts-min", type: "button", "aria-label": "Minimise", onclick: () => bar.classList.toggle("tts-small") }, "–")]),
    body,
    status,
  ]);
  document.body.append(bar);

  const picked = () => results().filter((r) => r.querySelector(".tts-pick input:checked"));
  const refreshCount = () => {
    const n = picked().length;
    addBtn.textContent = n ? `Add ${n} selected` : "Add selected";
    allBtn.textContent = n && n === results().length ? "Clear selection" : "Select all on this page";
  };
  const say = (msg, kind = "") => {
    status.className = `tts-status ${kind}`;
    status.replaceChildren(...[].concat(msg));
  };

  function renderBody() {
    if (!state.connected) {
      body.replaceChildren(
        el("p", {}, "Connect your True Scholars account to add these papers to your searches."),
        el("button", { class: "tts-btn tts-primary", type: "button", onclick: () => send({ type: "connect" }) }, "Connect"),
      );
      return;
    }
    select.replaceChildren(
      ...state.searches.map((s) => el("option", { value: s.id }, s.title.length > 70 ? `${s.title.slice(0, 69)}…` : s.title)),
      el("option", { value: "__new" }, "+ New search…"),
    );
    if (state.searchId && state.searches.some((s) => s.id === state.searchId)) select.value = state.searchId;
    else select.value = state.searches[0] ? state.searches[0].id : "__new";
    question.hidden = select.value !== "__new";
    body.replaceChildren(el("label", { class: "tts-label" }, ["Send to", select]), question, el("div", { class: "tts-row" }, [allBtn, addBtn]));
    refreshCount();
  }
  select.addEventListener("change", () => {
    question.hidden = select.value !== "__new";
    if (select.value !== "__new") send({ type: "setSearch", searchId: select.value });
  });

  async function load() {
    const me = await send({ type: "me" });
    state.connected = !me.error;
    state.searches = me.searches || [];
    state.searchId = (await send({ type: "getSearch" })).searchId;
    renderBody();
    if (me.error && me.error !== "not-connected") say(me.error, "tts-err");
  }

  // ───── each result ─────
  for (const r of results()) {
    if (r.querySelector(".tts-tools")) continue;
    const box = el("input", { type: "checkbox", "aria-label": `Select: ${text(r.querySelector(".gs_rt")).slice(0, 120)}`, onchange: refreshCount });
    const one = el("button", { class: "tts-add", type: "button", onclick: () => addPicked([r]) }, "+ Add to True Scholars");
    const tools = el("div", { class: "tts-tools" }, [el("label", { class: "tts-pick" }, [box, "Select"]), one]);
    (r.querySelector(".gs_ri") || r).append(tools);
  }

  function toggleAll() {
    const all = results();
    const on = picked().length !== all.length;
    for (const r of all) {
      const b = r.querySelector(".tts-pick input");
      if (b && !b.disabled) b.checked = on;
    }
    refreshCount();
  }

  async function addPicked(list) {
    if (state.busy) return;
    if (!state.connected) {
      say("Connect your account first.", "tts-err");
      return;
    }
    const rows = list || picked();
    if (!rows.length) {
      say("Tick the papers you want first, or use a paper's own Add button.", "tts-err");
      return;
    }
    const items = rows.map(readResult).filter(Boolean);
    const newSearch = select.value === "__new";
    if (newSearch && question.value.trim().length < 15) {
      say("Write your research question in a full sentence for the new search.", "tts-err");
      question.focus();
      return;
    }
    state.busy = true;
    say(`Adding ${items.length} paper${items.length === 1 ? "" : "s"}…`);
    const r = await send({ type: "add", payload: { from: "scholar", projectId: newSearch ? undefined : select.value, question: newSearch ? question.value.trim() : undefined, items } });
    state.busy = false;
    if (r.error) {
      if (r.error === "not-connected") {
        state.connected = false;
        renderBody();
        say("Your browser was disconnected. Connect it again.", "tts-err");
      } else say(r.error, "tts-err");
      return;
    }
    for (const row of rows) {
      const t = row.querySelector(".tts-tools");
      if (t) t.replaceChildren(el("span", { class: "tts-done" }, "✓ Added to True Scholars"));
    }
    if (newSearch) {
      await send({ type: "setSearch", searchId: r.projectId });
      await load();
    }
    refreshCount();
    const parts = [`Added ${r.added}`];
    if (r.already) parts.push(`${r.already} already there`);
    const open = el("a", { href: "#", class: "tts-link", onclick: (e) => { e.preventDefault(); send({ type: "open", url: r.url }); } }, "Open the search");
    say([`${parts.join(" · ")}. We're getting the free copies and reading them now. `, open], "tts-ok");
  }

  load();
})();
