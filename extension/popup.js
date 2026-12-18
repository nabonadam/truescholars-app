// The Connector's toolbar popup: connect the account, choose where papers go, and add the article on
// the current page (from the citation details journals put in their pages). Reads the page only when
// the person clicks "Add this article".

const APP = "https://app.thetruescholars.com";
const $ = (id) => document.getElementById(id);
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
const say = (msg, kind = "") => {
  $("status").className = kind;
  $("status").replaceChildren(...[].concat(msg));
};

// runs in the page when the person asks: the article's citation details, as journals publish them
function readArticle() {
  const meta = (names) => {
    for (const n of names) {
      const m = document.querySelector(`meta[name="${n}" i], meta[property="${n}" i]`);
      if (m && m.content && m.content.trim()) return m.content.trim();
    }
    return "";
  };
  const all = (name) => [...document.querySelectorAll(`meta[name="${name}" i]`)].map((m) => m.content.trim()).filter(Boolean);
  const title = meta(["citation_title", "dc.title", "DC.Title", "eprints.title"]);
  const doi = meta(["citation_doi", "dc.identifier", "DC.Identifier", "prism.doi", "bepress_citation_doi"]);
  return {
    title,
    doi,
    url: location.href,
    pdfUrl: meta(["citation_pdf_url"]),
    authors: all("citation_author").slice(0, 30),
    year: Number((meta(["citation_publication_date", "citation_date", "dc.date", "citation_year"]).match(/\d{4}/) || [])[0]) || undefined,
    venue: meta(["citation_journal_title", "citation_conference_title", "citation_publisher"]),
    snippet: meta(["citation_abstract", "dc.description", "description"]).slice(0, 1500),
  };
}

async function main() {
  const me = await send({ type: "me" });
  const main = $("main");
  if (me.error === "not-connected" || me.error) {
    main.replaceChildren(
      el("p", {}, "Connect your True Scholars account. Then add papers from Google Scholar or any journal page to your Literature Retrieval searches."),
      el("button", { class: "primary", onclick: async () => { await send({ type: "connect" }); window.close(); } }, "Connect"),
    );
    if (me.error && me.error !== "not-connected") say(me.error, "err");
    return;
  }
  const { searchId } = await send({ type: "getSearch" });
  const select = el("select", { "aria-label": "Send to which search" }, [
    ...me.searches.map((s) => el("option", { value: s.id }, s.title.length > 60 ? `${s.title.slice(0, 59)}…` : s.title)),
    el("option", { value: "__new" }, "+ New search…"),
  ]);
  select.value = searchId && me.searches.some((s) => s.id === searchId) ? searchId : me.searches[0] ? me.searches[0].id : "__new";
  const question = el("input", { type: "text", placeholder: "Your research question, in a full sentence", maxlength: "1500" });
  question.hidden = select.value !== "__new";
  select.addEventListener("change", () => {
    question.hidden = select.value !== "__new";
    if (select.value !== "__new") send({ type: "setSearch", searchId: select.value });
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const onScholar = tab && /^https:\/\/scholar\.google\./.test(tab.url || "");
  const article = el("div", { class: "card" });
  if (onScholar) article.append(el("p", {}, "Tick papers on this Google Scholar page and use the bar at the bottom right, or each paper's own Add button."));
  else
    article.append(
      el("p", { class: "muted" }, "On a journal's article page?"),
      el("button", { class: "primary", onclick: () => addArticle(tab, select, question) }, "Add this article"),
    );

  main.replaceChildren(
    el("p", { class: "muted" }, `Connected as ${me.name}.`),
    el("label", {}, ["Papers go to", select]),
    question,
    article,
    el("div", { class: "row" }, [
      el("a", { href: "#", onclick: (e) => { e.preventDefault(); send({ type: "open", url: `${APP}/tools/find` }); } }, "Your searches"),
      el("a", { href: "#", onclick: async (e) => { e.preventDefault(); await send({ type: "disconnect" }); main.replaceChildren(el("p", {}, "Disconnected from this browser.")); } }, "Disconnect"),
    ]),
  );
}

async function addArticle(tab, select, question) {
  if (!tab || !/^https?:/.test(tab.url || "")) return say("Open an article's page first.", "err");
  const newSearch = select.value === "__new";
  if (newSearch && question.value.trim().length < 15) return say("Write your research question in a full sentence for the new search.", "err");
  let found;
  try {
    [{ result: found }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readArticle });
  } catch {
    return say("This page can't be read. Try the article's own page on the journal's site.", "err");
  }
  if (!found || (!found.title && !found.doi)) return say("This page doesn't look like an article: no citation details were found.", "err");
  if (!found.title) found.title = tab.title || found.doi;
  say("Adding…");
  const r = await send({ type: "add", payload: { from: "page", projectId: newSearch ? undefined : select.value, question: newSearch ? question.value.trim() : undefined, items: [found] } });
  if (r.error) return say(r.error === "not-connected" ? "Your browser was disconnected. Connect it again." : r.error, "err");
  if (newSearch) await send({ type: "setSearch", searchId: r.projectId });
  say([r.added ? "Added. We're getting the free copy and reading it now. " : "Already in this search. ", el("a", { href: "#", onclick: (e) => { e.preventDefault(); send({ type: "open", url: r.url }); } }, "Open the search")], "ok");
}

main();
