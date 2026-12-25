import { createHash } from "node:crypto";

const revision = "389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da";
const base = "https://huggingface.co/minishlab/potion-base-2M/resolve/" + revision;
const topics = {
  "Web3": "web3 dapp decentralized ethereum solidity smart contracts blockchain",
  "Crypto": "cryptocurrency bitcoin tokens wallet payments blockchain",
  "DevOps": "devops continuous integration pipeline ci cd deployments automation",
  "Developer tools": "developer software coding editor compiler cli command line tools debugging testing",
  "AI and ML": "artificial intelligence machine learning llm ai neural networks agents chatbot inference",
  "Data": "data analytics charts databases SQL visualization statistics data pipeline",
  "Infrastructure": "cloud deployment infrastructure servers networking kubernetes docker backend automation",
  "Web and mobile": "web frontend website mobile app design UI components browser interface",
  "Productivity": "productivity writing notes tasks documents calendar collaboration organization"
};

async function asset(name, hash) {
  const response = await fetch(base + "/" + name, {signal: AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error("Model download unavailable");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw new Error("Model integrity check failed");
  return bytes;
}

// Potion is a static embedding model. Average its WordPiece vectors in-process.
async function classifier() {
  const [tokens, weights] = await Promise.all([
    asset("tokenizer.json", "e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50"),
    asset("model.safetensors", "f95ffde02ad06f63ae38eb9d400038cd5ccaf8411ec3cb650c6025113f96cbb8")
  ]);
  const vocab = new Map(Object.entries(JSON.parse(tokens).model.vocab));
  const start = 8 + Number(weights.readBigUInt64LE());
  const vectors = new Float32Array(weights.buffer, weights.byteOffset + start, vocab.size * 64);
  function embed(text) {
    const result = new Float32Array(64);
    for (const word of text.toLowerCase().match(/[a-z0-9]+/g) || []) {
      if (word.length > 64) continue;
      let offset = 0;
      while (offset < word.length) {
        let end = word.length;
        let token;
        while (end > offset) {
          token = vocab.get((offset ? "##" : "") + word.slice(offset, end));
          if (token !== undefined) break;
          end--;
        }
        if (token === undefined) break;
        for (let i = 0; i < result.length; i++) result[i] += vectors[token * 64 + i];
        offset = end;
      }
    }
    const norm = Math.hypot(...result) || 1;
    return result.map(value => value / norm);
  }
  const categories = Object.entries(topics).map(([name, text]) => [name, embed(text)]);
  return text => {
    const vector = embed(text);
    let best = 0;
    let label = "Other";
    for (const [topic, category] of categories) {
      const similarity = vector.reduce((sum, value, i) => sum + value * category[i], 0);
      if (similarity > best) {
        best = similarity;
        label = topic;
      }
    }
    return label;
  };
}

const signals = new Map([
  ["help", "help-wanted-issues:>0"],
  ["first", "good-first-issues:>0"],
  ["new", "good-first-issues:>0"],
  ["all", ""]
]);

export async function repositories(term, signal, page, size = 50, sort = "") {
  if (!signals.has(signal) || !Number.isInteger(page) || page < 1 || page * size > 1000 ||
      typeof term !== "string" || term.length > 100 || /[:"\r\n]/.test(term)) {
    throw new RangeError("Invalid search");
  }
  const query = [term.trim(), signals.get(signal), "archived:false is:public"].filter(Boolean).join(" ");
  const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  const url = new URL("https://api.github.com/search/repositories");
  url.search = new URLSearchParams({q: signal === "new" ? query + " created:>=" + since : query, page, per_page: size});
  if (sort) url.searchParams.set("sort", sort);
  const headers = {"User-Agent": "OpenWatch"};
  if (process.env.GITHUB_TOKEN) headers.Authorization = "Bearer " + process.env.GITHUB_TOKEN;
  const response = await fetch(url, {headers, signal: AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error("GitHub search returned " + response.status);
  const data = await response.json();
  const projects = data.items.filter(item => !item.private && !item.archived).map(item => ({
    repo: item.full_name,
    description: (item.description || "").slice(0, 250),
    language: item.language,
    tags: item.topics || [],
    stars: item.stargazers_count,
    license: item.license?.spdx_id,
    signals: signal === "all" ? [] : [signal === "new" ? "first" : signal]
  }));
  return {projects, total: data.total_count, partial: data.incomplete_results,
    more: page * size < Math.min(1000, data.total_count)};
}

export async function scan() {
  // Mix recent activity with a different domain each day.
  const domains = ["web3", "crypto", "machine learning", "devops", "web", "data", "networking"];
  const domain = domains[Math.floor(Date.now() / 86400000) % domains.length];
  const searches = [
    repositories("", "help", 1, 100, "updated"),
    repositories("", "first", 1, 100, "updated"),
    repositories(domain, "help", 1, 50),
    repositories(domain, "first", 1, 50),
    repositories("", "new", 1, 50, "updated")
  ];
  const [classify, batches] = await Promise.all([
    classifier().catch(() => () => "Other"),
    Promise.allSettled(searches)
  ]);
  const unique = new Map();
  let partial = false;
  for (const batch of batches) {
    if (batch.status === "rejected") {
      partial = true;
      continue;
    }
    partial ||= batch.value.partial;
    for (const item of batch.value.projects) {
      if (!item.license || item.license === "NOASSERTION") continue;
      const previous = unique.get(item.repo);
      if (previous) {
        previous.signals = [...new Set([...previous.signals, ...item.signals])];
        continue;
      }
      item.topic = classify(item.description + " " + item.tags.join(" "));
      delete item.tags;
      unique.set(item.repo, item);
    }
  }
  if (!unique.size) throw new Error("No eligible projects");
  return {checked: new Date().toISOString(), projects: [...unique.values()], partial, domain};
}
