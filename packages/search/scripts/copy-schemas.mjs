import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDirectory = path.join(packageRoot, "src");
const outputDirectory = path.join(packageRoot, "dist");

await mkdir(outputDirectory, { recursive: true });
await Promise.all([
  copyFile(path.join(sourceDirectory, "schema.sqlite.sql"), path.join(outputDirectory, "schema.sqlite.sql")),
  copyFile(path.join(sourceDirectory, "schema.postgres.sql"), path.join(outputDirectory, "schema.postgres.sql")),
]);
