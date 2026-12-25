#!/bin/sh
# Builds the local bundle only when the e-Sword folder changed, then imports
# only the sources that are new or changed into PostgreSQL.
set -eu

ROOT="${OSSB_ROOT:-/app}"
BUNDLE_ROOT="${OSSB_BUNDLE_ROOT:-${ROOT}/content-output/bundles}"
OUTPUT_ROOT="${OSSB_OUTPUT_ROOT:-${ROOT}/content-output}"
CACHE_ROOT="${OUTPUT_ROOT}/.cache"
STAMP_FILE="${CACHE_ROOT}/esword-stamp.txt"
ESWORD_DIR="${OSSB_ESWORD_DIR:-${ROOT}/esword}"
ACTIVE_POINTER="${BUNDLE_ROOT}/active.json"

node_json_field() {
  # Reads JSON on stdin and prints one top-level field.
  FIELD="$1" node -e '
    let input = "";
    process.stdin.on("data", (chunk) => { input += chunk; });
    process.stdin.on("end", () => {
      try { console.log(JSON.parse(input)[process.env.FIELD] ?? ""); }
      catch { console.log(""); }
    });
  '
}

bundle_id_from_active() {
  if [ ! -f "$ACTIVE_POINTER" ]; then
    echo ""
    return
  fi
  ACTIVE_POINTER="$ACTIVE_POINTER" node -e '
    const fs = require("fs");
    try { console.log(JSON.parse(fs.readFileSync(process.env.ACTIVE_POINTER, "utf8")).bundleId ?? ""); }
    catch { console.log(""); }
  '
}

db_bundle_id() {
  node -e '
    const { Pool } = require("pg");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    pool.query("SELECT bundle_id FROM active_library WHERE singleton = TRUE")
      .then((result) => console.log(result.rows[0]?.bundle_id ?? ""))
      .catch(() => console.log(""))
      .finally(() => pool.end());
  '
}

esword_stamp() {
  # Hash of file names, sizes, and modification times: cheap to compute even
  # for gigabytes of modules, and changes whenever a module is added, removed,
  # or replaced.
  ESWORD_DIR="$ESWORD_DIR" node -e '
    const fs = require("fs");
    const path = require("path");
    const crypto = require("crypto");
    let entries;
    try {
      entries = fs.readdirSync(process.env.ESWORD_DIR, { withFileTypes: true })
        .filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
    } catch {
      console.log("");
      process.exit(0);
    }
    const hash = crypto.createHash("sha256");
    for (const name of entries) {
      const stat = fs.statSync(path.join(process.env.ESWORD_DIR, name));
      hash.update(`${name}:${stat.size}:${stat.mtimeMs}\n`);
    }
    console.log(hash.digest("hex"));
  '
}

BUNDLE_ID=""
STAMP="$(esword_stamp)"
SAVED_STAMP="$(cat "$STAMP_FILE" 2>/dev/null || true)"

if [ -n "$STAMP" ] && [ "$STAMP" = "$SAVED_STAMP" ] && [ -n "$(bundle_id_from_active)" ]; then
  BUNDLE_ID="$(bundle_id_from_active)"
  echo "e-Sword modules unchanged since the last build; skipping bundle build."
else
  if [ -n "$STAMP" ]; then
    echo "e-Sword modules changed; rebuilding the local bundle (unchanged modules are cached)..."
  else
    echo "No e-Sword folder mounted; using the active bundle pointer."
  fi
  if [ -n "$STAMP" ]; then
    BUNDLE_JSON="$(node packages/content-pipeline/dist/cli.js bundle --local --json --output "$BUNDLE_ROOT")"
    BUNDLE_ID="$(printf '%s' "$BUNDLE_JSON" | node_json_field bundleId)"
    if [ -z "$BUNDLE_ID" ]; then
      echo "Could not determine the built bundle ID." >&2
      exit 1
    fi
    node packages/content-pipeline/dist/cli.js activate-bundle --bundle-id "$BUNDLE_ID" --output "$BUNDLE_ROOT" >/dev/null
    mkdir -p "$CACHE_ROOT"
    printf '%s' "$STAMP" > "$STAMP_FILE"
  else
    BUNDLE_ID="$(bundle_id_from_active)"
  fi
fi

if [ -z "$BUNDLE_ID" ]; then
  echo "No bundle is available. Build one with 'npm run content:local-bundle' or mount esword/." >&2
  exit 1
fi

CURRENT="$(db_bundle_id)"
if [ "$CURRENT" = "$BUNDLE_ID" ] && [ "${OSSB_FORCE_IMPORT:-0}" != "1" ]; then
  echo "Bundle ${BUNDLE_ID} is already imported; no library changes to import."
  exit 0
fi

if [ "$CURRENT" = "$BUNDLE_ID" ]; then
  echo "Bundle ${BUNDLE_ID} is already imported; reimporting because OSSB_FORCE_IMPORT=1."
fi
echo "Importing bundle ${BUNDLE_ID} (only new or changed sources are written)..."
node packages/api/dist/cli.js import-bundle --allow-local "$BUNDLE_ROOT/$BUNDLE_ID"
