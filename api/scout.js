import { getCache } from "@vercel/functions";
import { scan } from "../scout.mjs";

const key = "openwatch:contributors:v2";
let running;

export default async function handler(req, res) {
  const cache = getCache();
  const scheduled = process.env.CRON_SECRET &&
    req.headers.authorization === "Bearer " + process.env.CRON_SECRET;
  const saved = await cache.get(key);
  if (saved && !scheduled && Date.now() - Date.parse(saved.checked) < 900000) return res.json(saved);
  try {
    // Bootstrap empty regions on first read. A failed scan keeps the last good batch.
    running ??= scan().then(async result => {
      if (result.partial && saved && !saved.partial && Date.now() - Date.parse(saved.checked) < 86400000) {
        return {...saved, stale: true};
      }
      await cache.set(key, result, {ttl: 7 * 86400});
      return result;
    }).finally(() => { running = undefined; });
    return res.json(await running);
  } catch (error) {
    console.error("OpenWatch discovery:", error.message);
    if (saved) return res.json({...saved, stale: true});
    return res.status(503).json({error: "Discovery unavailable"});
  }
}
