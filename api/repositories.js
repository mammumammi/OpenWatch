import { repositories } from "../scout.mjs";

export default async function handler(req, res) {
  const {q = "", signal = "all", page = "1"} = req.query;
  try {
    const result = await repositories(q, signal, Number(page));
    res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300");
    return res.json(result);
  } catch (error) {
    if (error instanceof RangeError) {
      return res.status(400).json({error: "Enter a repository name or keywords without search qualifiers."});
    }
    return res.status(503).json({error: "GitHub search unavailable or rate limited. Retry in a minute."});
  }
}
