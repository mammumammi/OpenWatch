import { createHash } from "node:crypto";

const revision = "389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da";
const base = "https://huggingface.co/minishlab/potion-base-2M/resolve/" + revision;
const topics = {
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

export async function scan() {
  const daysAgo = days => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const query = "created:>=" + daysAgo(90) + " pushed:>=" + daysAgo(7) +
    " stars:>=25 good-first-issues:>0 archived:false is:public";
  const url = new URL("https://api.github.com/search/repositories");
  url.search = new URLSearchParams({q: query, sort: "updated", per_page: 50});
  const headers = {"User-Agent": "OpenWatch"};
  if (process.env.GITHUB_TOKEN) headers.Authorization = "Bearer " + process.env.GITHUB_TOKEN;
  const response = await fetch(url, {headers, signal: AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error("GitHub search unavailable");
  const data = await response.json();
  if (data.incomplete_results) throw new Error("Incomplete GitHub results");
  const classify = await classifier();
  const projects = [];
  for (const item of data.items) {
    if (!item.description || !item.license?.spdx_id || item.license.spdx_id === "NOASSERTION") continue;
    const topic = classify(item.description + " " + item.topics.join(" "));
    projects.push({repo:item.full_name, description:item.description.slice(0,250),
      language:item.language, topic, stars:item.stargazers_count, license:item.license.spdx_id});
  }
  if (!projects.length) throw new Error("No eligible projects");
  return {checked:new Date().toISOString(), projects};
}
