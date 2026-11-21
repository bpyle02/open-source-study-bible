import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

export function readJsonFile(filePath: string): unknown {
  const raw = readFileSync(filePath);
  const jsonText = filePath.toLowerCase().endsWith(".gz")
    ? gunzipSync(raw).toString("utf8")
    : raw.toString("utf8");
  return JSON.parse(jsonText) as unknown;
}
