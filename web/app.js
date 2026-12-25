const byId = id => document.getElementById(id);
const form = byId("filters");
const watchlist = JSON.parse(localStorage.getItem("watchlist") || "[]");
let matches = [];
let viewingSaved = false;
let activeTab = "activity";
let filters;
let loading = false;
let featuredData;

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
    "Run the documented checks and open a focused pull request" + (item.number ? " referencing #" + item.number : "") + "."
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
        panel.append(link(snippet.text + " ↗", url + "#L" + snippet.line));
      }
    }
  } catch (error) {
    docs.textContent = error.message;
  }
}

function card(item, suggestion = false) {
  const article = element("article", "");
  const meta = element("div", "", "meta");
  const index = watchlist.findIndex(saved => key(saved) === key(item));
  const save = element("button", index < 0 ? (suggestion ? "＋ Watch replacement" : "＋ Watch") : "✓ Watching",
    index < 0 ? "" : "watching");
  save.onclick = () => {
    if (index < 0) watchlist.unshift({...item, state: "Saved · recheck availability"});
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
  const tags = [item.language, item.level, ...item.labels].filter(Boolean);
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
  actions.append(element("small", viewingSaved && !suggestion ? item.state : reasons.join(" · ")), toggle);
  if (viewingSaved && item.evidence) actions.append(link("View pull request ↗", item.evidence));
  article.append(actions, panel);
  return article;
}

function watchedItem(item) {
  const group = element("div", "", "watched-item");
  group.append(card(item));
  if (item.availability !== "unavailable") return group;
  if (!item.replacement) {
    group.append(element("p", item.replacementStatus || "Recheck to look for a replacement.", "replacement-status"));
    return group;
  }
  const label = element("h4", "Suggested replacement");
  const context = element("p", "Open and unassigned at the last check. Matched to your saved preferences.");
  const suggestion = element("section", "", "replacement");
  suggestion.append(label, context, card(item.replacement, true));
  group.append(suggestion);
  return group;
}

function render() {
  byId("count").textContent = watchlist.length;
  if (activeTab === "activity") return;
  byId("discover").classList.toggle("active", !viewingSaved);
  byId("saved").classList.toggle("active", viewingSaved);
  byId("heading").innerHTML = viewingSaved ? "Your <em>watchlist.</em>" : "Find your next <em>issue.</em>";
  byId("summary").textContent = viewingSaved
    ? "Recheck anytime or leave OpenWatch visible. When a saved issue becomes unavailable, we look for another match."
    : "Fresh, unassigned GitHub issues matched to your skills and goals.";
  byId("title").textContent = viewingSaved ? "Saved issues" : "Latest matches";
  const items = viewingSaved ? watchlist : matches;
  const list = byId("list");
  list.replaceChildren(...items.map(item => viewingSaved ? watchedItem(item) : card(item)));
  if (!items.length && !loading) {
    list.append(element("div", viewingSaved ? "Watch an issue from Discover to save it here."
      : "No matches to show. Try another language or recheck.", "empty"));
  }
}

async function findIssues(preferences) {
  const data = await request("issues", preferences);
  const params = new URLSearchParams(preferences);
  return {
    checked: data.checked,
    items: data.items.map(item => ({
      ...item, language: params.get("language"), level: params.get("level"), preferences
    }))
  };
}

async function check(item) {
  return request("check", {repo: item.repo, number: item.number});
}

async function recheckWatchlist(searches) {
  const saved = [...watchlist];
  const excluded = new Set(saved.map(key));
  for (const item of saved) {
    delete item.replacement;
    delete item.evidence;
    try {
      Object.assign(item, await check(item));
    } catch {
      item.availability = "unknown";
      item.state = "Recheck unavailable · verify on GitHub";
    }
    if (item.availability !== "unavailable") continue;

    // Older saved items retain their language and level. Use the current
    // preferences for fields that the older watchlist did not store.
    const preferences = new URLSearchParams(item.preferences || filters);
    if (item.language) preferences.set("language", item.language);
    if (item.level) preferences.set("level", item.level);
    const query = preferences.toString();
    item.preferences = query;
    item.replacementStatus = "No verified replacement in the latest matches.";
    try {
      if (!searches.has(query)) searches.set(query, findIssues(query));
      const {items} = await searches.get(query);
      const candidates = items.filter(candidate => !excluded.has(key(candidate))).slice(0, 3);
      for (const candidate of candidates) {
        if ((await check(candidate)).availability !== "open") continue;
        item.replacement = candidate;
        excluded.add(key(candidate));
        break;
      }
    } catch {
      item.replacementStatus = "Could not verify a replacement. Recheck to retry.";
    }
  }
  localStorage.setItem("watchlist", JSON.stringify(watchlist));
}

async function refresh() {
  if (loading) return;
  loading = true;
  byId("refresh").disabled = true;
  form.querySelector(".primary").disabled = true;
  byId("status").textContent = "Checking GitHub for open issues…";
  byId("notice").textContent = "";
  try {
    const query = filters.toString();
    const currentSearch = findIssues(query);
    try {
      const {items, checked} = await currentSearch;
      matches = items;
      byId("status").textContent = "Last scan " + new Date(checked).toLocaleTimeString() +
        " · " + filters.get("language") + " · 15 min refresh";
    } catch (error) {
      byId("status").textContent = matches.length ? "Showing previous results" : "Scan unavailable";
      byId("notice").textContent = error.message;
    }
    await recheckWatchlist(new Map([[query, currentSearch]]));
    const unavailable = new Set(watchlist.filter(item => item.availability === "unavailable").map(key));
    matches = matches.filter(item => !unavailable.has(key(item)));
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
function switchTab(tab) {
  activeTab = tab;
  viewingSaved = tab === "saved";
  const overview = tab === "activity";
  byId("overview").hidden = !overview;
  byId("issues").hidden = overview;
  document.body.classList.toggle("compact", !overview);
  for (const button of document.querySelectorAll("nav button")) {
    button.classList.toggle("active", button.id === tab);
    button.setAttribute("aria-pressed", String(button.id === tab));
  }
  if (overview && featuredData) showFeature(featuredData);
  render();
}

for (const button of document.querySelectorAll("nav button")) {
  button.onclick = () => switchTab(button.id);
}
byId("refresh").onclick = refresh;
form.onsubmit = event => {
  event.preventDefault();
  if (loading) return;
  filters = new URLSearchParams(new FormData(form));
  localStorage.setItem("filters", filters.toString());
  switchTab("discover");
  refresh();
};

async function start() {
  const options = await request("options");
  for (const language of options.languages) byId("language").add(new Option(language, language));
  for (const goal of options.goals) byId("goal").add(new Option(goal, goal));
  const savedFilters = new URLSearchParams(localStorage.getItem("filters") || "");
  for (const name of ["language", "goal", "skills", "minutes", "level"]) {
    if (savedFilters.has(name)) byId(name).value = savedFilters.get(name);
  }
  filters = new URLSearchParams(new FormData(form));
  await refresh();
  setInterval(() => {
    if (!document.hidden) refresh();
  }, 900000);
}
start().catch(error => { byId("notice").textContent = error.message; });

function repositoryRow(project, index, highest) {
  const row = element("div", "", "project");
  const base = "https://github.com/" + project.repo;
  const details = element("details", "");
  const title = element("summary", "Guidelines & requirements");
  const content = element("div", "", "guide");
  details.append(title, content);
  details.ontoggle = () => {
    if (details.open && !content.childNodes.length) guide(project, content);
  };

  const rank = element("span", String(index + 1).padStart(2, "0"), "rank");
  const identity = element("div", "", "identity");
  const logo = element("img", "");
  logo.src = "https://avatars.githubusercontent.com/" + project.repo.split("/")[0] + "?s=96";
  logo.alt = "";
  logo.onerror = () => { logo.hidden = true; };
  const text = element("div", "");
  const name = link(project.repo, base);
  name.className = "project-name";
  const owner = link(project.owner + " ↗", project.website);
  owner.className = "owner";
  text.append(name, owner, element("p", project.description));
  identity.append(logo, text);
  const language = element("span", project.language, "language " + project.language);
  const volume = link(String(project.merges), base + "/pulls?q=" + encodeURIComponent(project.query));
  volume.className = "volume";
  volume.title = "View merged pull requests on GitHub";
  volume.style.setProperty("--share", (100 * project.merges / Math.max(1, highest)) + "%");
  const expand = element("button", "+", "expand");
  expand.setAttribute("aria-label", "Guidelines for " + project.repo);
  expand.setAttribute("aria-expanded", "false");
  expand.onclick = () => { details.open = !details.open; };
  details.addEventListener("toggle", () => {
    expand.textContent = details.open ? "−" : "+";
    expand.setAttribute("aria-expanded", String(details.open));
  });
  row.append(rank, identity, language, volume, expand, details);
  return row;
}

const names = {
  "vscode": "Visual Studio Code", "rust": "Rust", "pytorch": "PyTorch",
  "grafana": "Grafana", "next.js": "Next.js", "kubernetes": "Kubernetes",
  "transformers": "Transformers", "spark": "Apache Spark"
};

function showFeature(data) {
  const leader = data.projects[0];
  const slug = leader.repo.split("/")[1];
  const title = names[slug] || slug;
  const words = title.split(" ");
  const last = words.pop();
  byId("heading").replaceChildren(words.length ? words.join(" ") + " " : "", element("em", last));
  const company = link(leader.owner + " ↗", leader.website);
  byId("summary").replaceChildren(company, " · " + leader.description);
  byId("viewRepo").href = "https://github.com/" + leader.repo;
  const peak = Math.max(leader.commits, leader.previous, 1);
  byId("commits").textContent = leader.commits + " commits";
  byId("previous").textContent = leader.previous + " last week";
  const bars = byId("bars");
  bars.style.setProperty("--current", 100 * leader.commits / peak + "%");
  bars.style.setProperty("--previous", 100 * leader.previous / peak + "%");
  bars.setAttribute("aria-label", leader.commits + " default-branch commits versus " +
    leader.previous + " in the previous seven days");
  byId("period").textContent = "Default branch · " + data.start + " – " + data.end + " UTC";
}

function showProjects(data, cached) {
  featuredData = data;
  if (activeTab === "activity") showFeature(data);
  const date = value => new Date(value).toLocaleDateString("en-US", {
    month: "short", day: "numeric", timeZone: "UTC"
  });
  byId("window").textContent = (cached ? "Saved snapshot · " : "") +
    "Ranked by merged PRs across " + data.total + " featured projects · " +
    date(data.start) + " – " + date(data.end) + ", " + data.end.slice(0, 4) + " UTC";
  const search = byId("search");
  function filter() {
    const term = search.value.trim().toLowerCase();
    const rows = [];
    data.projects.forEach((project, index) => {
      const fields = [project.repo, project.owner, project.language, project.description];
      if (fields.join(" ").toLowerCase().includes(term)) {
        rows.push(repositoryRow(project, index, data.projects[0].merges));
      }
    });
    if (!rows.length) rows.push(element("p", "No featured repositories match this search.", "empty"));
    byId("repos").replaceChildren(...rows);
  }
  search.oninput = filter;
  filter();
}

async function loadActivity() {
  const live = fetch("/api/activity").then(response => response.ok ? response.json() : null).catch(() => null);
  const snapshot = await fetch("/snapshot.json").then(response => response.json()).catch(() => null);
  if (snapshot) showProjects(snapshot, true);
  const data = await live;
  if (data && data.projects.length) {
    if (snapshot && JSON.stringify(snapshot) === JSON.stringify(data)) {
      byId("window").textContent = byId("window").textContent.replace("Saved snapshot · ", "");
    } else showProjects(data, Boolean(data.cached));
  }
  else if (!snapshot) byId("window").textContent = "Activity unavailable. Reload to retry.";
}

switchTab("activity");
loadActivity();

const topic = byId("topic");
const feed = byId("discovered");
const more = byId("more");
const searchStatus = byId("searchStatus");
let batch;
let scanning = false;
let search;
let shown = 0;

function opportunity(item) {
  const article = element("article", "");
  const title = element("h3", "");
  const url = "https://github.com/" + item.repo;
  title.append(link(item.repo + " ↗", url));
  const license = item.license && item.license !== "NOASSERTION" ? item.license : "Check license";
  const meta = [item.topic, item.language, item.stars + " stars", license].filter(Boolean);
  const actions = element("div", "", "actions");
  if (!item.signals.length) actions.append(link("Open issues ↗", url + "/issues"));
  for (const signal of item.signals) {
    const label = signal === "help" ? "help wanted" : "good first issue";
    const query = 'is:open is:issue label:"' + label + '"';
    actions.append(link(label + " ↗", url + "/issues?q=" + encodeURIComponent(query)));
  }
  article.append(element("small", meta.join(" · ")), title, element("p", item.description), actions);
  return article;
}

function showScan(reset) {
  if (search || !batch) return;
  const items = batch.projects.filter(item => !topic.value || item.topic === topic.value);
  shown = reset ? 24 : Math.min(items.length, shown + 24);
  feed.replaceChildren(...items.slice(0, shown).map(opportunity));
  more.hidden = shown >= items.length;
  searchStatus.textContent = Math.min(shown, items.length) + " of " + items.length + " matching projects";
}

async function loadDiscoveries() {
  if (scanning) return;
  scanning = true;
  const result = await request("scout", {}).catch(() => null);
  scanning = false;
  if (!result?.projects) {
    byId("lastRun").textContent = "Scan unavailable. Select Seeking contributors to retry.";
    return;
  }
  const status = result.stale ? "Saved scan" : result.partial ? "Partial scan" : "Last scan";
  byId("lastRun").textContent = status + " · " + new Date(result.checked).toLocaleString() +
    " · " + result.projects.length + " repositories";
  if (batch?.checked === result.checked) return;
  batch = result;
  const selected = topic.value;
  const topics = new Set(result.projects.map(item => item.topic));
  topic.replaceChildren(new Option("All topics", ""));
  for (const name of [...topics].sort()) topic.add(new Option(name, name));
  if (topics.has(selected)) topic.value = selected;
  showScan(true);
}

async function searchPage(state) {
  if (state.pending) return;
  state.pending = true;
  more.hidden = true;
  searchStatus.textContent = "Searching GitHub…";
  try {
    const result = await request("repositories", {q: state.q, signal: state.signal, page: state.page});
    if (search !== state) return;
    for (const item of result.projects) {
      if (state.seen.has(item.repo)) continue;
      state.seen.add(item.repo);
      feed.append(opportunity(item));
    }
    state.page++;
    more.hidden = !result.more;
    searchStatus.textContent = (result.partial ? "Partial results · " : "") +
      state.seen.size + " shown · " + result.total.toLocaleString() + " GitHub matches" +
      (result.total > 1000 ? " · Narrow your search to reach beyond the first 1,000." : "");
  } catch (error) {
    if (search !== state) return;
    searchStatus.textContent = error.message;
    more.hidden = state.page === 1;
  } finally {
    state.pending = false;
  }
}

byId("repoSearch").onsubmit = event => {
  event.preventDefault();
  search = {q: byId("repoTerm").value.trim(), signal: byId("signal").value, page: 1, seen: new Set()};
  topic.hidden = true;
  feed.replaceChildren();
  searchPage(search);
};
byId("resetFeed").onclick = () => {
  search = null;
  byId("repoSearch").reset();
  topic.hidden = false;
  searchStatus.textContent = "";
  more.hidden = true;
  feed.replaceChildren();
  if (batch) showScan(true);
  else loadDiscoveries();
};
topic.onchange = () => showScan(true);
more.onclick = () => search ? searchPage(search) : showScan(false);

const programs = {
  gsoc: ["GSoC 2024", "https://summerofcode.withgoogle.com/archive/2024/organizations/"],
  gci: ["Google Code-in 2019", "https://codein.withgoogle.com/archive/2019/organization/"],
  lfx: ["LFX Mentorship 2024", "https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2024/01-Mar-May/README.md#"]
};

const directory = [
  {repo: "gnosis/gnosis_vpn", domains: ["Web3", "Networking"], description: "Explore Gnosis VPN, a decentralized virtual private network."},
  {repo: "opencv/opencv", domains: ["AI"], description: "Build computer vision tools for images and video.", gsoc: "opencv"},
  {repo: "jaegertracing/jaeger", domains: ["DevOps", "Data"], description: "Trace requests across services to find performance bottlenecks.", lfx: "jaeger"},
  {repo: "CircuitVerse/CircuitVerse", domains: ["Web", "Education"], description: "Help students build and simulate digital circuits in the browser.", gsoc: "circuitverseorg", gci: "5731512593416192/"},
  {repo: "wevm/viem", domains: ["Web3", "Web"], description: "Build TypeScript tools for apps that interact with Ethereum."},
  {repo: "bitcoin/bitcoin", domains: ["Crypto"], description: "Work on Bitcoin Core’s node software, wallet and testing tools."},
  {repo: "ethereum/go-ethereum", domains: ["Web3", "Crypto"], description: "Develop the Go client that runs Ethereum nodes."},
  {repo: "mlpack/mlpack", domains: ["AI", "Data"], description: "Implement and document machine learning algorithms in C++.", gsoc: "mlpack"},
  {repo: "django/django", tracker: "https://code.djangoproject.com/query?status=!closed", domains: ["Web"], description: "Improve a Python web framework, from database queries to admin forms.", gsoc: "django-software-foundation-8o"},
  {repo: "istio/ztunnel", domains: ["DevOps"], description: "Develop a Rust proxy for networking between Kubernetes workloads.", lfx: "istio"},
  {repo: "haiku/haiku", tracker: "https://dev.haiku-os.org/query?status=!closed", domains: ["Systems"], description: "Build a desktop operating system and its native applications.", gsoc: "haiku", gci: "5139189151039488/"}
];

function directoryCard(project) {
  const article = element("article", "");
  const url = "https://github.com/" + project.repo;
  const title = element("h3", "");
  title.append(link(project.repo + " ↗", url));
  article.append(element("small", project.domains.join(" · ")), title, element("p", project.description));
  const history = element("div", "", "history");
  for (const [key, [label, base]] of Object.entries(programs)) {
    if (project[key]) history.append(link(label + " ↗", base + project[key]));
  }
  const actions = element("div", "", "actions");
  if (project.tracker) {
    actions.append(link("Open tickets ↗", project.tracker));
  } else {
    actions.append(link("Open issues ↗", url + "/issues?q=is%3Aissue+is%3Aopen"),
      link("Good first issues ↗", url + "/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22"));
  }
  const details = element("details", "");
  const panel = element("div", "", "guide");
  details.append(element("summary", "Guidelines & requirements"), panel);
  details.ontoggle = () => {
    if (details.open && !panel.childNodes.length) guide(project, panel);
  };
  article.append(history, actions, details);
  return article;
}

const program = byId("program");
const domains = byId("domains");
let selectedDomain = "";
function renderDirectory() {
  for (const button of domains.children) {
    button.setAttribute("aria-pressed", String(button.value === selectedDomain));
  }
  const projects = directory.filter(project =>
    (!selectedDomain || project.domains.includes(selectedDomain)) &&
    (!program.value || project[program.value]));
  byId("results").textContent = projects.length
    ? projects.length + (projects.length === 1 ? " repository" : " repositories")
    : "No curated matches. Choose All domains or clear the program filter.";
  byId("collection").replaceChildren(...projects.map(directoryCard));
}
for (const domain of ["", ...new Set(directory.flatMap(project => project.domains))]) {
  const button = element("button", domain || "All domains");
  button.value = domain;
  button.onclick = () => {
    selectedDomain = domain;
    renderDirectory();
  };
  domains.append(button);
}
program.onchange = renderDirectory;

const feeds = {weekly: "ranking", recent: "newFeed", directory: "catalog"};
function selectFeed(feed) {
  for (const [tab, panel] of Object.entries(feeds)) {
    byId(panel).hidden = tab !== feed;
    byId(tab).setAttribute("aria-pressed", String(tab === feed));
  }
  if (feed === "recent" && !byId("discovered").childElementCount) loadDiscoveries();
  if (feed === "directory") renderDirectory();
}
for (const tab of Object.keys(feeds)) byId(tab).onclick = () => selectFeed(tab);
byId("explore").onclick = () => selectFeed("directory");
selectFeed(location.hash === "#catalog" ? "directory" : "weekly");
setInterval(() => {
  if (!document.hidden && activeTab === "activity" && !search) loadDiscoveries();
}, 900000);
