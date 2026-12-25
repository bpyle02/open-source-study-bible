import { copyFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import {
  ESWORD_BIBLE_EXTENSIONS,
  ESWORD_COMMENTARY_EXTENSIONS,
  isEswordModuleEncrypted,
} from "./esword.js";
import { eswordModuleId } from "./sources.js";

const IMPORTABLE_EXTENSIONS = [...ESWORD_BIBLE_EXTENSIONS, ...ESWORD_COMMENTARY_EXTENSIONS];

export interface ImportedModule {
  readonly name: string;
  readonly id: string;
}

export interface SkippedModule {
  readonly name: string;
  readonly reason: string;
}

export interface EswordModuleImportResult {
  readonly copied: readonly ImportedModule[];
  readonly skipped: readonly SkippedModule[];
}

/**
 * Copy unlocked e-Sword modules from an existing e-Sword resource directory
 * into `esword/`. Encrypted/premium modules are skipped with a reason rather
 * than copied into a bundle that cannot import them.
 */
export async function importEswordModules(
  sourceDirectory: string,
  targetDirectory: string,
  options: { overwrite?: boolean } = {},
): Promise<EswordModuleImportResult> {
  const entries = await readdir(sourceDirectory, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile() && IMPORTABLE_EXTENSIONS.includes(path.extname(entry.name).toLowerCase()))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));

  await mkdir(targetDirectory, { recursive: true });
  const existing = (await readdir(targetDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);

  const copied: ImportedModule[] = [];
  const skipped: SkippedModule[] = [];
  for (const name of names) {
    const id = eswordModuleId(name);
    const conflicting = existing.find((candidate) => eswordModuleId(candidate) === id && candidate !== name);
    if (conflicting !== undefined) {
      skipped.push({ name, reason: `source ID ${id} is already used by ${conflicting}` });
      continue;
    }

    const sourcePath = path.join(sourceDirectory, name);
    let encrypted = false;
    try {
      encrypted = isEswordModuleEncrypted(sourcePath);
    } catch (error) {
      skipped.push({ name, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (encrypted) {
      skipped.push({ name, reason: "encrypted/premium module; needs the publisher's unlocked copy" });
      continue;
    }

    const targetPath = path.join(targetDirectory, name);
    if (!options.overwrite && existing.includes(name)) {
      skipped.push({ name, reason: "already present in esword/ (use --overwrite to replace)" });
      continue;
    }

    await copyFile(sourcePath, targetPath);
    if (!existing.includes(name)) existing.push(name);
    copied.push({ name, id });
  }

  return { copied, skipped };
}
