const byId = id => document.getElementById(id);
const form = byId("filters");
const watchlist = JSON.parse(localStorage.getItem("watchlist") || "[]");
let matches = [];
let viewingSaved = false;
let filters;
let loading = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function link(text, url) {
  const node = element("a", text);
  node.href = url;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}

async function request(path, params) {
  const response = await fetch("/api/" + path + "?" + new URLSearchParams(params));
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function key(item) {
  return item.repo + "#" + item.number;
}

async function guide(item, panel) {
  const base = "https://github.com/" + item.repo;
  panel.textContent = "Reading contribution guidelines…";
  const steps = element("ol", "");
  for (const text of [
    "Check the issue for new comments and linked work. Follow the project's assignment policy.",
    "Read the project setup instructions below. Fork, create a branch and reproduce the issue.",
    "Make a focused change, run the documented checks and open a pull request referencing #" + item.number + "."
  ]) steps.append(element("li", text));
  panel.replaceChildren(steps, link("Browse repository ↗", base));
  const docs = element("p", "Checking repository documents…");
  panel.append(docs);
  try {
    const result = await request("guide", {repo: item.repo});
    docs.textContent = result.docs.length ? "From the repository" : "No standard guide found. Check the repository for setup steps.";
    for (const doc of result.docs) {
      const url = base + "/blob/HEAD/" + doc.name;
      panel.append(link(doc.name + " ↗", url));
      for (const snippet of doc.snippets) {
        panel.append(element("p", snippet.text), link("Line " + snippet.line, url + "#L" + snippet.line));
      }
    }
  } catch (error) {
    docs.textContent = error.message;
  }
}

function card(item) {
  const article = element("article", "");
  const meta = element("div", "", "meta");
  const index = watchlist.findIndex(saved => key(saved) === key(item));
  const save = element("button", index < 0 ? "＋ Watch" : "✓ Watching", index < 0 ? "" : "watching");
  save.onclick = () => {
    if (index < 0) watchlist.unshift({...item, state: "Matched in latest search"});
    else watchlist.splice(index, 1);
    localStorage.setItem("watchlist", JSON.stringify(watchlist));
    render();
  };
  meta.append(element("b", item.repo), "#" + item.number, "·",
    new Date(item.created).toLocaleDateString(undefined, {month:"short", day:"numeric"}), save);
  const heading = element("h3", "");
  const url = "https://github.com/" + item.repo + "/issues/" + item.number;
  heading.append(link(item.title, url));
  article.append(meta, heading);
  const tags = [item.language, ...item.labels];
  for (const tag of tags) article.append(element("span", tag, "tag"));
  const reasons = [];
  if (item.terms.length) reasons.push("Matched " + item.terms.join(", "));
  if (item.small) reasons.push("Small-task label");
  if (!reasons.length) reasons.push("Language match");
  const actions = element("div", "", "actions");
  const toggle = element("button", "Contribution guide ↓");
  const panel = element("div", "", "guide");
  panel.hidden = true;
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    toggle.textContent = panel.hidden ? "Contribution guide ↓" : "Close guide ↑";
    if (!panel.hidden && !panel.childNodes.length) guide(item, panel);
  };
  actions.append(element("small", viewingSaved ? item.state : reasons.join(" · ")), toggle);
  article.append(actions, panel);
  return article;
}

function render() {
  byId("count").textContent = watchlist.length;
  byId("discover").classList.toggle("active", !viewingSaved);
  byId("saved").classList.toggle("active", viewingSaved);
  byId("heading").textContent = viewingSaved ? "Your watchlist" : "Find your next issue";
  byId("summary").textContent = viewingSaved
    ? "Saved in this browser. Rechecks run every 15 minutes while this page is active."
    : "Fresh, unassigned GitHub issues matched to your skills and goals.";
  byId("title").textContent = viewingSaved ? "Saved issues" : "Latest matches";
  const items = viewingSaved ? watchlist : matches;
  const list = byId("list");
  list.replaceChildren(...items.map(card));
  if (!items.length && !loading) {
    list.append(element("div", viewingSaved ? "Watch an issue from Discover to save it here."
      : "No matches to show. Try another language or recheck.", "empty"));
  }
}

async function refresh() {
  if (loading) return;
  loading = true;
  byId("refresh").disabled = true;
  form.querySelector(".primary").disabled = true;
  byId("status").textContent = "Checking GitHub for open issues…";
  byId("notice").textContent = "";
  try {
    const data = await request("issues", filters);
    const previous = matches;
    matches = data.items.map(item => ({...item, language: filters.get("language")}));
    const current = new Set(matches.map(key));
    const replaced = previous.filter(item => !current.has(key(item)));
    await Promise.all(watchlist.map(async item => {
      if (current.has(key(item))) {
        item.state = "Matched in latest search";
        return;
      }
      try {
        const result = await request("check", {repo: item.repo, number: item.number});
        item.state = result.state;
      } catch {
        item.state = "Recheck unavailable · verify on GitHub";
      }
    }));
    localStorage.setItem("watchlist", JSON.stringify(watchlist));
    byId("status").textContent = "Last scan " + new Date(data.checked).toLocaleTimeString() +
      " · " + filters.get("language") + " · 15 min refresh";
    if (replaced.length) byId("notice").textContent =
      replaced.length + " previous matches dropped out of the latest shortlist. Saved issues stay on your watchlist.";
  } catch (error) {
    byId("status").textContent = matches.length ? "Showing previous results" : "Scan unavailable";
    byId("notice").textContent = error.message;
  } finally {
    loading = false;
    byId("refresh").disabled = false;
    form.querySelector(".primary").disabled = false;
    render();
  }
}

byId("import").onclick = async () => {
  const feedback = byId("feedback");
  feedback.textContent = "Checking public repositories…";
  try {
    const data = await request("profile", {user: byId("user").value.trim().replace(/^@/, "")});
    if (!data.languages.length) {
      feedback.textContent = "No supported languages found. Choose one below.";
      return;
    }
    byId("language").value = data.languages[0];
    feedback.textContent = "Detected " + data.languages.join(", ") + ". Apply with Find matches.";
  } catch (error) {
    feedback.textContent = error.message;
  }
};
byId("discover").onclick = () => { viewingSaved = false; render(); };
byId("saved").onclick = () => { viewingSaved = true; render(); };
byId("refresh").onclick = refresh;
form.onsubmit = event => {
  event.preventDefault();
  filters = new URLSearchParams(new FormData(form));
  localStorage.setItem("filters", filters.toString());
  viewingSaved = false;
  render();
  refresh();
};

async function start() {
  const options = await request("options");
  for (const language of options.languages) byId("language").add(new Option(language, language));
  for (const goal of options.goals) byId("goal").add(new Option(goal, goal));
  const savedFilters = new URLSearchParams(localStorage.getItem("filters") || "");
  for (const name of ["language", "goal", "skills", "minutes"]) {
    if (savedFilters.has(name)) byId(name).value = savedFilters.get(name);
  }
  filters = new URLSearchParams(new FormData(form));
  await refresh();
  setInterval(refresh, 900000);
}
start().catch(error => { byId("notice").textContent = error.message; });
