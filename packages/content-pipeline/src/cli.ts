import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildManifest } from "./manifest.js";
import { importBibleArchive } from "./bible.js";
import { importCommentaryArchive } from "./commentary.js";
import { importCrossReferenceArchive } from "./crossReference.js";
import { importFootnoteArchive } from "./footnote.js";
import { importInterlinearArchive } from "./interlinear.js";
import { importSermonArchive } from "./sermon.js";
import { importUserContent } from "./userContent.js";
import { buildValidationReport } from "./validation.js";
import { activateBundle, buildLocalBundle, buildPublicBundle } from "./bundle.js";
import { importEswordModules } from "./importEswordModules.js";
import { buildPublicValidationReport } from "./publicValidation.js";
import { buildMigrationParityReport } from "./migrationParity.js";
import { verifyActiveBundle } from "./bundle.js";

async function main(): Promise<void> {
  const [command = "manifest", ...rest] = process.argv.slice(2);
  const options = parseOptions(rest);

  if (command === "manifest") {
    const manifest = await buildManifest(options.root, { includeHashesAndSizes: !options.fast });
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output} (${manifest.sources.length} sources)`);
    return;
  }

  if (command === "import-bible") {
    const translation = importBibleArchive(options.input);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(translation, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output} (${translation.chapters.length} chapters)`);
    return;
  }

  if (command === "import-commentary") {
    const sourceId = options.sourceId ?? path.basename(options.input).replace(/\.json\.gz$|\.gz$/, "");
    const commentary = importCommentaryArchive(options.input, sourceId);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(commentary, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output} (${commentary.chapters.length} chapters)`);
    return;
  }

  if (command === "import-sermon") {
    const sourceId = options.sourceId ?? path.basename(options.input).replace(/\.json\.gz$|\.gz$/, "");
    const sermon = importSermonArchive(options.input, sourceId);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(sermon, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output} (${sermon.sermons.length} sermons)`);
    return;
  }

  if (command === "import-cross-reference") {
    const sourceId = options.sourceId ?? path.basename(options.input).replace(/\.json\.gz$|\.gz$/, "");
    const archive = importCrossReferenceArchive(options.input);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(archive, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output} (${archive.references.length} references)`);
    return;
  }

  if (command === "import-interlinear") {
    const archive = importInterlinearArchive(options.input);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(archive, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output} (${archive.verses.length} verses, ${archive.wordCount} words)`);
    return;
  }

  if (command === "import-footnotes") {
    const archive = importFootnoteArchive(options.input);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(archive, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output} (${archive.footnotes.length} footnotes)`);
    return;
  }

  if (command === "import-user-content") {
    const content = await importUserContent(options.root);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(content, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output}`);
    return;
  }

  if (command === "validate") {
    const report = await buildValidationReport(options.root, options.database);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output}`);
    for (const comparison of report.comparisons) {
      console.log(`${comparison.name}: database=${comparison.database}, imported=${comparison.imported}, ${comparison.status}`);
    }
    return;
  }

  if (command === "bundle") {
    const outputRoot = options.output === "validation-report.json"
      ? path.join(options.root, "content-output", "bundles")
      : options.output;
    const manifest = options.local
      ? await buildLocalBundle(options.root, outputRoot, {
        onSkip: (source, reason) => console.warn(`Skipped ${source.path}: ${reason}`),
      })
      : await buildPublicBundle(options.root, outputRoot);
    if (options.json) {
      // Machine-readable output for scripts (the Docker import service).
      console.log(JSON.stringify({
        bundleId: manifest.bundleId,
        distribution: manifest.distribution ?? "public",
        sources: manifest.sources.length,
      }));
      return;
    }
    const label = manifest.distribution === "local" ? "local" : "public";
    console.log(`Built ${label} bundle ${manifest.bundleId} (${manifest.sources.length} sources)`);
    console.log(`Bundle directory: ${path.join(outputRoot, manifest.bundleId)}`);
    console.log(`Next: npm run content:activate -- --bundle-id ${manifest.bundleId}`);
    if (manifest.distribution === "local") {
      console.log("Local bundles are not public releases; import with npm run api:import-local-bundle.");
    }
    return;
  }

  if (command === "import-esword-modules") {
    if (!options.from) throw new Error("The import-esword-modules command requires --from <e-Sword resource directory>.");
    const target = path.join(options.root, "esword");
    const result = await importEswordModules(options.from, target, { overwrite: options.overwrite });
    console.log(`Copied ${result.copied.length} unlocked module(s) into ${target}:`);
    for (const item of result.copied) console.log(`  ${item.name} (${item.id})`);
    for (const item of result.skipped) console.warn(`Skipped ${item.name}: ${item.reason}`);
    return;
  }

  if (command === "validate-public") {
    const report = await buildPublicValidationReport(options.root, options.database);
    await mkdir(path.dirname(options.output), { recursive: true });
    await writeFile(options.output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`Wrote ${options.output}`);
    console.log(
      `Public sources: ${report.summary.publicSources}; matches: ${report.summary.matches}; ` +
      `exceptions: ${report.summary.documentedExceptions}; mismatches: ${report.summary.mismatches}`,
    );
    if (report.summary.status === "fail") process.exitCode = 1;
    return;
  }

  if (command === "parity") {
    const bundleRoot = options.bundleRoot ?? path.join(options.root, "content-output", "bundles");
    let libraryDatabase = options.libraryDatabase;
    if (!libraryDatabase) {
      const activeBundle = await verifyActiveBundle(bundleRoot);
      libraryDatabase = path.join(bundleRoot, activeBundle.bundleId, "library.sqlite");
    }
    const report = buildMigrationParityReport(options.database, libraryDatabase, options.root);
    const output = options.output === "validation-report.json"
      ? path.join(options.root, "content-output", "migration-parity-report.json")
      : options.output;
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`Wrote ${output}`);
    for (const check of report.checks) {
      console.log(`${check.name}: ${check.status}, ${check.mismatches} differences`);
    }
    console.log(`Overall parity: ${report.summary.status}`);
    if (report.summary.status === "fail") process.exitCode = 1;
    return;
  }

  if (command === "activate-bundle") {
    if (!options.bundleId) throw new Error("The activate-bundle command requires --bundle-id.");
    const outputRoot = options.output === "validation-report.json"
      ? path.join(options.root, "content-output", "bundles")
      : options.output;
    const activation = await activateBundle(outputRoot, options.bundleId);
    console.log(`Activated public bundle ${activation.bundleId}`);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

function parseOptions(args: readonly string[]): {
  root: string;
  output: string;
  input: string;
  sourceId: string | null;
  database: string;
  bundleId: string | null;
  libraryDatabase: string | null;
  bundleRoot: string | null;
  from: string | null;
  fast: boolean;
  local: boolean;
  overwrite: boolean;
  json: boolean;
} {
  const options = {
    root: process.cwd(),
    output: "validation-report.json",
    input: "",
    sourceId: null as string | null,
    database: path.join(process.cwd(), "cache", "reader.sqlite3"),
    bundleId: null as string | null,
    libraryDatabase: null as string | null,
    bundleRoot: null as string | null,
    from: null as string | null,
    fast: false,
    local: false,
    overwrite: false,
    json: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--root") options.root = requireValue(args, ++index, arg);
    else if (arg === "--output") options.output = requireValue(args, ++index, arg);
    else if (arg === "--input") options.input = requireValue(args, ++index, arg);
    else if (arg === "--source-id") options.sourceId = requireValue(args, ++index, arg);
    else if (arg === "--database") options.database = requireValue(args, ++index, arg);
    else if (arg === "--bundle-id") options.bundleId = requireValue(args, ++index, arg);
    else if (arg === "--library-database") options.libraryDatabase = requireValue(args, ++index, arg);
    else if (arg === "--bundle-root") options.bundleRoot = requireValue(args, ++index, arg);
    else if (arg === "--from") options.from = requireValue(args, ++index, arg);
    else if (arg === "--local") options.local = true;
    else if (arg === "--overwrite") options.overwrite = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--fast") options.fast = true;
    else throw new Error(`Unknown option: ${arg}`);
  }

  return options;
}

function requireValue(args: readonly string[], index: number, option: string): string {
  const value = args[index];
  if (value === undefined) throw new Error(`Missing value for ${option}`);
  return value;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
