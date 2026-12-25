import { getCache } from "@vercel/functions";
import { scan } from "../scout.mjs";

const key = "openwatch:daily-projects:v1";
let running;

export default async function handler(req, res) {
  const cache = getCache();
  const scheduled = process.env.CRON_SECRET &&
    req.headers.authorization === "Bearer " + process.env.CRON_SECRET;
  const saved = await cache.get(key);
  if (saved && !scheduled) return res.json(saved);
  try {
    // Bootstrap empty regions on first read. A failed scan keeps the last good batch.
    running ??= scan().finally(() => { running = undefined; });
    const result = await running;
    await cache.set(key, result, {ttl: 7 * 86400});
    return res.json(result);
  } catch (error) {
    console.error("OpenWatch discovery:", error.message);
    return res.status(503).json({error: "Discovery unavailable"});
  }
}
