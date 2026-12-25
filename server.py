"""OpenWatch single-user preview. Only public GitHub data is requested."""
import json
import math
import os
import re
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

WEB = Path(__file__).parent / "web"
LANGUAGES = ("TypeScript", "Python", "JavaScript", "Rust", "Go", "Java", "Ruby")
GOALS = {
    "Any contribution": "",
    "Testing": "test tests testing unit spec coverage",
    "Documentation": "docs documentation readme example examples guide",
    "Bug fixes": "fix bug error fails broken crash",
    "UI development": "css component layout ui styling accessibility",
}
REPO = r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+"


def github(path, **params):
    url = "https://api.github.com/" + path + "?" + urlencode(params)
    headers = {"User-Agent": "OpenWatch", "Accept": "application/vnd.github+json"}
    if os.getenv("GITHUB_TOKEN"):
        headers["Authorization"] = "Bearer " + os.environ["GITHUB_TOKEN"]
    with urlopen(Request(url, headers=headers), timeout=10) as response:
        return json.load(response)


def tokens(value):
    return Counter(re.findall(r"[a-z0-9+#]{2,}", value.lower()))


def rank(items, goal, skills, minutes):
    """Rank by TF-IDF cosine similarity and explicit scope labels."""
    query = tokens(GOALS[goal] + " " + skills)
    frequencies = Counter()
    docs = []
    for item in items:
        labels = " ".join(label["name"] for label in item["labels"])
        document = tokens((item["title"] + " ") * 3 + labels + " " + (item["body"] or "")[:1200])
        frequencies.update(document.keys())
        docs.append(document)

    def weight(term):
        return 1 + math.log((len(items) + 1) / (frequencies[term] + 1))

    def norm(vector):
        return math.sqrt(sum((count * weight(term)) ** 2 for term, count in vector.items())) or 1

    results = []
    for item, doc in zip(items, docs):
        repo = item["repository_url"].split("/repos/")[-1]
        if not re.fullmatch(REPO, repo) or item.get("assignees") or item.get("pull_request"):
            continue
        shared = query.keys() & doc.keys()
        dot = sum(query[t] * doc[t] * weight(t) ** 2 for t in sorted(shared))
        score = dot / (norm(query) * norm(doc))
        labels = [label["name"] for label in item["labels"]]
        small = any(re.search(r"\b(small|easy|trivial|xs|quick)\b", label, re.I) for label in labels)
        if minutes <= 90:
            score += 0.15 if small else 0
        results.append((score, dict(repo=repo, number=item["number"], title=item["title"],
                                    created=item["created_at"], labels=labels[:5],
                                    terms=sorted(shared)[:4], small=small)))
    results.sort(key=lambda row: row[0], reverse=True)
    selected = {}
    for _, result in results:
        selected.setdefault(result["repo"], result)
    return list(selected.values())[:6]


def discover(params):
    language = params.get("language", "TypeScript")
    goal = params.get("goal", "Any contribution")
    minutes = int(params.get("minutes", "90"))
    if language not in LANGUAGES or goal not in GOALS or minutes not in (45, 90, 240):
        raise ValueError
    query = (f'is:issue is:open label:"good first issue" language:{language} '
             'no:assignee -linked:pr comments:0 archived:false is:public')
    data = github("search/issues", q=query, sort="created", per_page=50)
    if data["incomplete_results"]:
        raise URLError("Partial results")
    return dict(items=rank(data["items"], goal, params.get("skills", "")[:500], minutes),
                checked=datetime.now(timezone.utc).isoformat())


def check_issue(repo, number):
    if not re.fullmatch(REPO, repo) or not number.isdigit():
        raise ValueError
    issue = github(f"repos/{repo}/issues/{int(number)}")
    if issue["state"] == "closed":
        return {"state": "Closed"}
    if issue["assignees"]:
        return {"state": "Assigned"}
    if issue["comments"]:
        return {"state": "Discussion started · check for claims"}
    return {"state": "Open and unassigned · verify linked PRs"}


def profile(user):
    if not re.fullmatch(r"[a-zA-Z0-9-]{1,39}", user):
        raise ValueError
    repos = github(f"users/{user}/repos", sort="pushed", per_page=30)
    languages = Counter(repo["language"] for repo in repos
                        if not repo["fork"] and not repo["private"] and repo["language"] in LANGUAGES)
    return {"languages": list(dict(languages.most_common()))}


def read_doc(repo, name):
    url = f"https://raw.githubusercontent.com/{repo}/HEAD/{name}"
    try:
        with urlopen(url, timeout=6) as response:
            content = response.read(80000).decode(errors="replace")
    except HTTPError as error:
        if error.code == 404:
            return None
        raise
    lines = content.splitlines()
    relevant = re.compile(r"pull request|before submitting|run (the )?tests|npm test|pnpm test|pytest|getting started|contribut|installation", re.I)
    snippets = [dict(line=i + 1, text=line.strip()[:250]) for i, line in enumerate(lines)
                if relevant.search(line) and not line.startswith(("![", "[!"))]
    return dict(name=name, snippets=snippets[:5])


def guide(repo):
    if not re.fullmatch(REPO, repo) or repo.split("/")[1] in (".", ".."):
        raise ValueError
    names = ["CONTRIBUTING.md", ".github/CONTRIBUTING.md", "README.md"]
    with ThreadPoolExecutor(max_workers=3) as pool:
        return {"docs": [doc for doc in pool.map(lambda name: read_doc(repo, name), names) if doc]}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Keep profile details out of request logs.

    def send_data(self, status, data, mime="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        request = urlsplit(self.path)
        params = {k: v[0] for k, v in parse_qs(request.query).items()}
        try:
            if request.path == "/api/issues":
                self.send_data(200, discover(params))
            elif request.path == "/api/profile":
                self.send_data(200, profile(params.get("user", "")))
            elif request.path == "/api/check":
                self.send_data(200, check_issue(params.get("repo", ""), params.get("number", "")))
            elif request.path == "/api/guide":
                self.send_data(200, guide(params.get("repo", "")))
            elif request.path == "/api/options":
                self.send_data(200, dict(languages=LANGUAGES, goals=list(GOALS)))
            elif request.path in ("/", "/app.js", "/style.css"):
                filename = request.path[1:] or "index.html"
                mime = {"html": "text/html", "js": "text/javascript", "css": "text/css"}
                self.send_data(200, (WEB / filename).read_bytes(), mime[filename.split(".")[-1]])
            else:
                self.send_data(404, {"error": "Page not found"})
        except ValueError:
            self.send_data(400, {"error": "Check your filters or GitHub username."})
        except HTTPError as error:
            message = "GitHub request failed. Try again later."
            if error.code in (403, 429):
                message = "GitHub rate limit reached. Retry later or use manual filters."
            elif error.code == 404:
                message = "GitHub resource not found."
            self.send_data(502, {"error": message})
        except (URLError, TimeoutError, ConnectionError):
            self.send_data(503, {"error": "Could not complete the GitHub check. Please retry."})


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.getenv("PORT", 8080))), Handler).serve_forever()
