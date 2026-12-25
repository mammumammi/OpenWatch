# OpenWatch

Find recent open-source issues based on language, learning goals, and interests. Save issues locally and check the repository's contribution instructions.

## Run

Use Python 3.10+ and Node.js 22.13+ with npm.

```sh
npm ci
npm run build
python3 server.py
```

Open http://localhost:8080. Set PORT to change the port. The server listens on all interfaces for a private preview. Use a trusted environment. An optional GITHUB_TOKEN with read access to public data increases API limits. Never commit credentials.

## How it works

- Python serves a browser client and calls the GitHub REST API. Profile import suggests a language using up to 30 recently pushed public repositories. Manual preferences work independently.
- Each scan requests the latest 50 open, unassigned public issues matching the selected level labels with zero comments, excluding archived repositories and linked pull requests through GitHub search filters. Search indexing can lag. Confirm availability before starting.
- TF-IDF cosine similarity compares skills and goal terms with issue content. Sessions up to 90 minutes favor small-task labels. One issue per repo appears in the top six. These are heuristics, not duration estimates.
- Preferences and watched issues persist in browser local storage. Rechecks run on load, on request, and every 15 minutes while the page is visible. OpenWatch looks for closed issues, assignments, and open PRs with a closing reference in the first 100 issue timeline events. For an unavailable issue, it keeps the original and checks the highest-ranked unwatched alternatives using the saved language, level, goal, skills and time. Discussion without a confirmed change prompts a review. A failed search keeps previous matches. A failed issue check leaves availability unverified.
- The guide combines a general PR checklist with matching excerpts from standard Markdown files on the default branch. Missing documents or API limits may require following the repo link.

## Verify

Run `python3 -m unittest`. For a live check, choose Python and Testing, select Find matches, watch an issue, open its guide, and recheck the watchlist.

## Background discovery

Vercel calls /api/scout daily at 01:15 UTC. Configure CRON_SECRET in production. The visible overview also checks every 15 minutes outside manual searches. Cached scans younger than 15 minutes are reused. Each scan checks the latest 100 updated public repositories for each of GitHub's help-wanted and good-first-issue signals, plus 50 per signal for a rotating daily keyword and up to 50 recently created beginner projects. The job deduplicates results and marks partial responses. It filters out unrecognized licenses and uses [Potion Base 2M](https://huggingface.co/minishlab/potion-base-2M) embeddings to classify projects by topic on the function CPU. A successful batch stays in Vercel Runtime Cache for up to seven days. No hosted AI key is needed.

Search GitHub directly by name or keyword to find projects outside the scan, including public projects with unknown licenses. Check their license and contribution policy. GitHub returns up to 1,000 results per query in pages of 50. Search labels are indexed signals and may include issues already assigned.

The Python preview invokes Node.js for discovery and repository search on demand. Keep Node.js on PATH when starting the server. Without GITHUB_TOKEN, the preview serves the dated activity snapshot to reserve anonymous GitHub searches for discovery and matching. Vercel provides the schedule and runtime cache. To exercise discovery locally run:

```sh
node --input-type=module -e 'import {scan} from "./scout.mjs"; console.log(await scan())'
```

## Data

- The homepage ranks eight featured projects by merged PRs over seven complete UTC days. The leading project shows default-branch commit counts compared to the prior week. A dated snapshot covers GitHub API outages.
- The browser extracts skills from text PDFs (first ten pages), DOCX or TXT up to 5 MB. The file stays on the device. Applying preferences sends the editable skills and filters to the issue search API. Image-only PDFs require manual skill entry.
