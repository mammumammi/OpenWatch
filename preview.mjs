import { readFileSync } from "node:fs";
import { repositories, scan } from "./scout.mjs";

const {path, params} = JSON.parse(readFileSync(0, "utf8"));
try {
  const result = path === "/api/scout"
    ? await scan()
    : await repositories(params.q ?? "", params.signal ?? "all", Number(params.page ?? 1));
  console.log(JSON.stringify(result));
} catch (error) {
  if (error instanceof RangeError) process.exitCode = 2;
  else process.exitCode = 1;
}
