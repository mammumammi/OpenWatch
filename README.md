# OpenWatch

Find recent open-source issues based on language, learning goals, and interests. Save issues locally and check the repository's contribution instructions.

## Run

Use Python 3.10+ with no external dependencies.

```sh
python3 server.py
```

Open http://localhost:8080. Set PORT to change the port. The server listens on all interfaces for a private preview. Use a trusted environment. An optional GITHUB_TOKEN with read access to public data increases API limits. Never commit credentials.

## How it works

- Python serves a browser client and calls the GitHub REST API. Profile import suggests a language using up to 30 recently pushed public repositories. Manual preferences work independently.
- Each scan requests the latest 50 open, unassigned public good first issues with zero comments, excluding archived repositories and linked pull requests through GitHub search filters. Search indexing can lag. Confirm availability before starting.
- TF-IDF cosine similarity compares skills and goal terms with issue content. Sessions up to 90 minutes favor small-task labels. One issue per repo appears in the top six. These are heuristics, not duration estimates.
- Preferences and watched issues persist in browser local storage. While the page runs, the client refreshes every 15 minutes and checks saved issues outside the results individually. A failed search keeps previous matches. A failed issue check leaves availability unverified.
- The guide combines a general PR checklist with matching excerpts from standard Markdown files on the default branch. Missing documents or API limits may require following the repo link.

## Verify

Run `python3 -m unittest`. For a live check, choose Python and Testing, select Find matches, watch an issue, open its guide, and recheck the watchlist.

This early prototype uses local text ranking. It does not yet include an LLM, background jobs after the tab closes, or private résumé processing.
