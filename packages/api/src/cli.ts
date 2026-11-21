import path from "node:path";
import { Pool } from "pg";
import { config as loadDotenv } from "dotenv";
import { verifyActiveBundle } from "@ossb/content-pipeline";
import { buildApiServer, postgresPoolAdapter } from "./server.js";
import { importPublicBundleToPostgres } from "./importer.js";

loadDotenv({ path: path.resolve(process.cwd(), ".env") });

async function main(): Promise<void> {
  const [command = "serve", ...args] = process.argv.slice(2);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL must point to the PostgreSQL database.");
  const pool = new Pool({ connectionString, max: 10 });

  try {
    if (command === "import-bundle") {
      const bundleRoot = process.env.OSSB_BUNDLE_ROOT ?? path.join(process.cwd(), "content-output", "bundles");
      const bundleDirectory = args[0] ?? path.join(bundleRoot, (await verifyActiveBundle(bundleRoot)).bundleId);
      const result = await importPublicBundleToPostgres(pool, bundleDirectory);
      console.log(
        `Imported ${result.importedSources} public sources from ${result.bundleId}: ` +
        `${result.searchDocuments} search documents, ${result.bibleChapters} Bible chapters, ` +
        `${result.commentaryChapters} commentary chapters, ${result.crossReferences} cross-references, ` +
        `${result.interlinearWords} interlinear words.`,
      );
      return;
    }

    if (command === "serve") {
      const host = process.env.HOST ?? "127.0.0.1";
      const port = parsePort(process.env.PORT ?? "3000");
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
