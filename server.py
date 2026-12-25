"""OpenWatch single-user preview. Only public GitHub data is requested."""
import json
from functools import lru_cache
from time import time
import math
import os
import re
import subprocess
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

from rankings import activity

WEB = Path(__file__).parent / "web"
LANGUAGES = ("TypeScript", "Python", "JavaScript", "Rust", "Go", "Java", "Ruby")
GOALS = {
    "Any contribution": "",
    "Testing": "test tests testing unit spec coverage",
    "Documentation": "docs documentation readme example examples guide",
    "Bug fixes": "fix bug error fails broken crash",
    "UI development": "css component layout ui styling accessibility",
}
LEVELS = {
    "Beginner": '"good first issue",beginner,"difficulty: easy"',
    "Intermediate": 'intermediate,"difficulty: medium","level: intermediate",medium',
    "Advanced": 'advanced,"difficulty: hard","level: advanced",hard',
}
REPO = r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+"


def github(path, *, count_pages=False, **params):
    url = "https://api.github.com/" + path + "?" + urlencode(params)
    headers = {"User-Agent": "OpenWatch", "Accept": "application/vnd.github+json"}
    if os.getenv("GITHUB_TOKEN"):
        headers["Authorization"] = "Bearer " + os.environ["GITHUB_TOKEN"]
    with urlopen(Request(url, headers=headers), timeout=10) as response:
        data = json.load(response)
        if count_pages:
            last = re.search(r'[?&]page=(\d+)[^>]*>; rel="last"', response.headers.get("Link", ""))
            if last:
                return int(last.group(1))
            if 'rel="next"' in response.headers.get("Link", ""):
                raise URLError("Missing last page")
            return len(data)
        return data


@lru_cache(maxsize=1)
def hourly_activity(hour):
    data = activity(github)
    if len(data["projects"]) < data["total"]:
        raise URLError("Incomplete activity window")
    return data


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
    level = params.get("level", "Beginner")
    if level not in LEVELS:
        raise ValueError
    query = (f"is:issue is:open label:{LEVELS[level]} language:{language} "
             'no:assignee -linked:pr comments:0 archived:false is:public')
    data = github("search/issues", q=query, sort="created", per_page=50)
    if data["incomplete_results"]:
        raise URLError("Partial results")
    return dict(items=rank(data["items"], goal, params.get("skills", "")[:500], minutes),
                checked=datetime.now(timezone.utc).isoformat())


def check_issue(repo, number):
    if not re.fullmatch(REPO, repo) or repo.split("/")[1] in (".", "..") or not re.fullmatch(r"[0-9]{1,10}", number):
        raise ValueError
    number = int(number)
    path = f"repos/{repo}/issues/{number}"
    issue = github(path)
    if issue.get("pull_request"):
        raise ValueError
    if issue["state"] == "closed":
        return {"state": "Closed on GitHub", "availability": "unavailable"}
    if issue["assignees"]:
        return {"state": "Assigned on GitHub", "availability": "unavailable"}
    # A cross-reference alone may be a passing mention. Require an open PR
    # with an explicit closing reference to this issue.
    reference = re.compile(
        rf"\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\s+{re.escape(repo)}#{number}\b",
        re.I,
    )
    local_reference = re.compile(rf"\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\s+#{number}\b", re.I)
    for event in github(f"{path}/timeline", per_page=100):
        if event["event"] != "cross-referenced":
            continue
        source = (event.get("source") or {}).get("issue") or {}
        if source.get("state") != "open" or not source.get("pull_request"):
            continue
        body = source.get("body") or ""
        same_repo = source.get("repository_url", "").lower() == f"https://api.github.com/repos/{repo}".lower()
        if reference.search(body) or (same_repo and local_reference.search(body)):
            return {"state": "An open PR says it closes this issue", "availability": "unavailable",
                    "evidence": source.get("html_url")}
    if issue["comments"]:
        return {"state": "Discussion started · check for claims", "availability": "review"}
    return {"state": "Open and unassigned · check GitHub before starting", "availability": "open"}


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
    relevant = re.compile(r"prerequisite|required|must |you need|dependencies|install |before submitting|run (the )?tests|npm test|pnpm test|pytest|getting started|contribution guide|installation|sign a|CLA\b", re.I)
    snippets = [dict(line=i + 1, text=line.strip()[:250]) for i, line in enumerate(lines)
                if relevant.search(line) and not line.startswith(("![", "[!"))]
    return dict(name=name, snippets=snippets[:5])


def guide(repo):
    if not re.fullmatch(REPO, repo) or repo.split("/")[1] in (".", ".."):
        raise ValueError
    names = ["CONTRIBUTING.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md", "README.md"]
    with ThreadPoolExecutor(max_workers=3) as pool:
        return {"docs": [doc for doc in pool.map(lambda name: read_doc(repo, name), names) if doc]}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Keep profile details out of request logs.

    def send_data(self, status, data, mime="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        if self.path == "/api/activity" and status == 200:
            self.send_header("Vercel-CDN-Cache-Control", "max-age=3600, stale-while-revalidate=600")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        request = urlsplit(self.path)
        params = {k: v[0] for k, v in parse_qs(request.query).items()}
        try:
            if request.path == "/api/activity":
                self.send_data(200, hourly_activity(int(time() // 3600)))
            elif request.path == "/api/issues":
                self.send_data(200, discover(params))
            elif request.path == "/api/profile":
                self.send_data(200, profile(params.get("user", "")))
            elif request.path == "/api/check":
                self.send_data(200, check_issue(params.get("repo", ""), params.get("number", "")))
            elif request.path == "/api/guide":
                self.send_data(200, guide(params.get("repo", "")))
            elif request.path == "/api/options":
                self.send_data(200, dict(languages=LANGUAGES, goals=list(GOALS)))
            elif request.path in ("/", "/app.js", "/style.css", "/orbit.webp", "/snapshot.json", "/resume.js", "/orbit.js", "/vendor/pdf.min.mjs",
                                  "/vendor/pdf.worker.min.mjs", "/vendor/browser.js"):
                filename = request.path[1:] or "index.html"
                mime = {"mjs": "text/javascript", "webp": "image/webp", "json": "application/json", "html": "text/html", "js": "text/javascript", "css": "text/css"}
                if not (WEB / filename).is_file():
                    self.send_data(404, {"error": "Run npm run build to prepare résumé scanning"})
                    return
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


class PreviewHandler(Handler):
    """Run the same Node discovery functions during local development."""

    def do_GET(self):
        request = urlsplit(self.path)
        # Leave anonymous search quota for discovery, matching and manual searches.
        if request.path == "/api/activity" and not os.getenv("GITHUB_TOKEN"):
            snapshot = json.loads((WEB / "snapshot.json").read_text())
            return self.send_data(200, {**snapshot, "cached": True})
        if request.path not in ("/api/scout", "/api/repositories"):
            return super().do_GET()
        params = {k: v[0] for k, v in parse_qs(request.query).items()}
        try:
            result = subprocess.run(
                ["node", str(WEB.parent / "preview.mjs")],
                input=json.dumps({"path": request.path, "params": params}).encode(),
                stdout=subprocess.PIPE, timeout=25, check=True,
            )
        except subprocess.CalledProcessError as error:
            if error.returncode == 2:
                return self.send_data(400, {"error": "Check your repository search filters."})
            return self.send_data(503, {"error": "GitHub discovery unavailable. Try again later."})
        except (OSError, subprocess.TimeoutExpired):
            return self.send_data(503, {"error": "Check Node.js and network access for discovery."})
        self.send_data(200, result.stdout)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.getenv("PORT", 8080))), PreviewHandler).serve_forever()
