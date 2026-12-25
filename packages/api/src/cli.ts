import path from "node:path";
import { Pool } from "pg";
import { config as loadDotenv } from "dotenv";
import { verifyActiveBundle } from "@ossb/content-pipeline";
import { buildApiServer, postgresPoolAdapter } from "./server.js";
import { importBundleToPostgres } from "./importer.js";

loadDotenv({ path: path.resolve(process.cwd(), ".env") });

async function main(): Promise<void> {
  const [command = "serve", ...args] = process.argv.slice(2);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL must point to the PostgreSQL database.");
  const pool = new Pool({ connectionString, max: 10 });

  try {
    if (command === "import-bundle") {
      const allowLocalSources = args.includes("--allow-local");
      const explicit = args.find((argument) => !argument.startsWith("--"));
      const bundleRoot = process.env.OSSB_BUNDLE_ROOT ?? path.join(process.cwd(), "content-output", "bundles");
      const bundleDirectory = await resolveBundleDirectory(bundleRoot, explicit);
      console.log(`Importing bundle into ${redactDatabaseUrl(connectionString)} ...`);
      const result = await importBundleToPostgres(pool, bundleDirectory, { allowLocalSources });
      if (result.changedSources === 0 && result.removedSources === 0) {
        console.log(
          `Library is already up to date for ${result.bundleId} (${result.importedSources} sources, no changes imported).`,
        );
      } else {
        console.log(
          `Imported ${result.changedSources} new/updated and removed ${result.removedSources} ${result.distribution} sources ` +
          `from ${result.bundleId} (${result.importedSources} sources total): ` +
          `${result.searchDocuments} search documents, ${result.bibleChapters} Bible chapters, ` +
          `${result.commentaryChapters} commentary chapters, ${result.crossReferences} cross-references, ` +
          `${result.interlinearWords} interlinear words.`,
        );
      }
      return;
    }

    if (command === "serve") {
      const host = process.env.HOST ?? "127.0.0.1";
      const port = parsePort(process.env.PORT ?? "3000");
      await warnIfSchemaMissing(pool, connectionString);
      const app = buildApiServer({ database: postgresPoolAdapter(pool) });
      await app.listen({ host, port });
      console.log(`Open Source Study Bible API listening on http://${host}:${port}`);
      await new Promise<void>((resolve, reject) => {
        const shutdown = () => {
          void app.close().then(resolve, reject);
        };
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
      });
      return;
    }

    throw new Error(`Unknown command: ${command}. Expected "import-bundle" or "serve".`);
  } finally {
    await pool.end();
  }
}

async function resolveBundleDirectory(bundleRoot: string, explicit: string | undefined): Promise<string> {
  if (explicit) return explicit;
  try {
    return path.join(bundleRoot, (await verifyActiveBundle(bundleRoot)).bundleId);
  } catch (error) {
    const fallback = await onlyBundleDirectory(bundleRoot);
    if (fallback) {
      console.warn(`No active bundle pointer found; using the only available bundle: ${fallback}`);
      return fallback;
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `No active bundle was found in ${bundleRoot}. Run \`npm run content:bundle\` and ` +
      "`npm run content:activate -- --bundle-id <bundle-id>` first, or pass an explicit bundle directory. " +
      `(${detail})`,
    );
  }
}

async function onlyBundleDirectory(bundleRoot: string): Promise<string | null> {
  try {
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(bundleRoot, { withFileTypes: true });
    const bundleIds = entries
      .filter((entry) => entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name))
      .map((entry) => entry.name);
    if (bundleIds.length === 1) return path.join(bundleRoot, bundleIds[0]!);
    return null;
  } catch {
    return null;
  }
}

async function warnIfSchemaMissing(pool: Pool, connectionString: string): Promise<void> {
  try {
    const result = await pool.query<{ present: boolean }>(
      "SELECT to_regclass('public.active_library') IS NOT NULL AS present",
    );
    if (!result.rows[0]?.present) {
      console.error(
        `Warning: database ${redactDatabaseUrl(connectionString)} has no Open Source Study Bible schema. ` +
        "Run `npm run api:import-bundle` (against the same DATABASE_URL) before using the API.",
      );
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Warning: could not verify database schema at ${redactDatabaseUrl(connectionString)}: ${detail}`);
  }
}

function redactDatabaseUrl(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    if (url.password) url.password = "***";
    if (url.username) url.username = "***";
    return url.toString();
  } catch {
    return "<configured DATABASE_URL>";
  }
}

function parsePort(value: string): number {
  if (!/^\d+$/.test(value)) throw new Error("PORT must be an integer between 1 and 65535.");
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  return port;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
