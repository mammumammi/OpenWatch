"""A comparable seven-day window across the featured repositories."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.error import URLError

PROJECTS = [
    ("microsoft/vscode", "Microsoft", "https://www.microsoft.com", "TypeScript", "A full-featured code editor with built-in debugging, Git and extensions."),
    ("pytorch/pytorch", "PyTorch Foundation", "https://pytorch.org", "Python", "Deep learning framework for research and production machine learning."),
    ("rust-lang/rust", "Rust Project", "https://www.rust-lang.org", "Rust", "Compiler, standard library and tooling for the Rust programming language."),
    ("vercel/next.js", "Vercel", "https://vercel.com", "JavaScript", "React framework for server rendering, routing and full-stack web applications."),
    ("kubernetes/kubernetes", "Kubernetes", "https://kubernetes.io", "Go", "Automated deployment, scaling and management of containerized applications."),
    ("grafana/grafana", "Grafana Labs", "https://grafana.com", "TypeScript", "Monitor metrics, logs and traces through interactive dashboards and alerts."),
    ("huggingface/transformers", "Hugging Face", "https://huggingface.co", "Python", "Tools for training and running pretrained text, vision and audio models."),
    ("apache/spark", "Apache Software Foundation", "https://www.apache.org", "Scala", "Distributed processing engine for large-scale analytics and data engineering."),
]


def activity(github):
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=7)
    end = today - timedelta(days=1)

    def count(project):
        repo, owner, website, language, description = project
        query = f"repo:{repo} is:pr is:merged merged:{start}..{end}"
        try:
            data = github("search/issues", q=query, per_page=1)
        except (URLError, TimeoutError, ConnectionError, ValueError):
            return None
        if data.get("incomplete_results"):
            return None
        return dict(repo=repo, owner=owner, website=website, language=language,
                    description=description, merges=data["total_count"], query=query)

    with ThreadPoolExecutor(max_workers=3) as pool:
        projects = [item for item in pool.map(count, PROJECTS) if item]
    projects.sort(key=lambda item: item["merges"], reverse=True)
    if projects:
        leader = projects[0]
        for days, key in [(0, "commits"), (7, "previous")]:
            delta = timedelta(days=days)
            leader[key] = github(f"repos/{leader['repo']}/commits", count_pages=True,
                                 since=f"{start - delta}T00:00:00Z",
                                 until=f"{end - delta}T23:59:59Z", per_page=1)
    return dict(projects=projects, total=len(PROJECTS), start=str(start), end=str(end))
