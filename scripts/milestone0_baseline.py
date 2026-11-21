#!/usr/bin/env python3
"""Capture a read-only performance and content baseline for Milestone 0.

The script deliberately does not import app.py: importing the current application
can rebuild cache/reader.sqlite3. It uses only the Python standard library and
opens SQLite through a mode=ro URI.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import os
import platform
import sqlite3
import statistics
import sys
import time
import zlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATABASE = ROOT / "cache" / "reader.sqlite3"
DEFAULT_OUTPUT = ROOT / "docs" / "milestone-0" / "baseline.json"
REPORT_SCHEMA_VERSION = 1

DATASET_DIRECTORIES = (
    "bibles",
    "commentaries",
    "sermons",
    "cross-references",
    "footnotes",
    "interlinear",
    "book-introductions",
)
CACHE_MANIFEST_DIRECTORIES = (
    "bibles",
    "commentaries",
    "sermons",
    "footnotes",
    "cross-references",
)
DATABASE_TABLES = (
    "bible_books",
    "bible_chapters",
    "commentaries",
    "commentary_books",
    "commentary_chapters",
    "sermons",
    "sermon_references",
    "cross_references",
    "cross_reference_notes",
)
PASSAGES = (
    {"book_id": "GEN", "chapter": 1, "normalized_name": "genesis"},
    {"book_id": "PSA", "chapter": 119, "normalized_name": "psalms"},
    {"book_id": "JHN", "chapter": 3, "normalized_name": "john"},
)

CROSS_REFERENCE_SQL = """
    SELECT source_name, source_verse, target_reference, target_book_id,
           target_chapter, target_verse
    FROM cross_references
    WHERE source_book_id = ? AND source_chapter = ?
    ORDER BY source_verse, votes DESC, target_reference
"""
CROSS_REFERENCE_NOTE_SQL = """
    SELECT source_name, source_verse, text
    FROM cross_reference_notes
    WHERE source_book_id = ? AND source_chapter = ?
    ORDER BY source_verse, source_name
"""
BIBLE_CHAPTER_SQL = """
    SELECT payload
    FROM bible_chapters
    WHERE translation_id = 'BSB' AND book_id = ? AND chapter = ?
"""
COMMENTARY_SQL = """
    SELECT c.commentary_id, c.title, c.author, c.date_written, ch.entries
    FROM commentary_books AS b
    JOIN commentaries AS c ON c.commentary_id = b.commentary_id
    LEFT JOIN commentary_chapters AS ch
      ON ch.commentary_id = b.commentary_id
     AND ch.book_id = b.book_id
     AND ch.chapter = ?
    WHERE b.normalized_name = ?
    ORDER BY c.sort_order
"""
SERMON_SQL = """
    SELECT s.sermon_id, s.source_file, s.title, s.author,
           s.date_written, s.text, r.verse
    FROM sermon_references AS r
    JOIN sermons AS s ON s.sermon_id = r.sermon_id
    WHERE r.normalized_name = ? AND r.chapter = ?
    ORDER BY s.sort_order, r.verse
"""

Operation = Callable[[sqlite3.Connection, dict[str, Any]], int]


def positive_int(value: str) -> int:
    parsed = int(value)
    if parsed < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return parsed


def percentile_95(values: list[float]) -> float:
    """Return the nearest-rank p95, which is well-defined for small samples."""
    ordered = sorted(values)
    return ordered[math.ceil(0.95 * len(ordered)) - 1]


def timing_summary(samples: list[float]) -> dict[str, float]:
    return {
        "minimum_ms": round(min(samples), 3),
        "median_ms": round(statistics.median(samples), 3),
        "mean_ms": round(statistics.fmean(samples), 3),
        "p95_ms": round(percentile_95(samples), 3),
        "maximum_ms": round(max(samples), 3),
    }


def query_plan(connection: sqlite3.Connection, sql: str, params: tuple[Any, ...]) -> list[str]:
    rows = connection.execute(f"EXPLAIN QUERY PLAN {sql}", params).fetchall()
    return [str(row[-1]) for row in rows]


def bible_chapter_operation(connection: sqlite3.Connection, passage: dict[str, Any]) -> int:
    row = connection.execute(
        BIBLE_CHAPTER_SQL, (passage["book_id"], passage["chapter"])
    ).fetchone()
    if row is None:
        return 0
    payload = json.loads(zlib.decompress(row[0]))
    return sum(
        len(block.get("verses", []))
        for block in payload.get("blocks", [])
        if isinstance(block, dict)
    )


def cross_reference_operation(connection: sqlite3.Connection, passage: dict[str, Any]) -> int:
    rows = connection.execute(
        CROSS_REFERENCE_SQL, (passage["book_id"], passage["chapter"])
    ).fetchall()
    return len(rows)


def cross_reference_note_operation(connection: sqlite3.Connection, passage: dict[str, Any]) -> int:
    rows = connection.execute(
        CROSS_REFERENCE_NOTE_SQL, (passage["book_id"], passage["chapter"])
    ).fetchall()
    return len(rows)


def commentary_operation(connection: sqlite3.Connection, passage: dict[str, Any]) -> int:
    rows = connection.execute(
        COMMENTARY_SQL, (passage["chapter"], passage["normalized_name"])
    ).fetchall()
    for row in rows:
        if row[4] is not None:
            json.loads(zlib.decompress(row[4]))
    return len(rows)


def sermon_operation(connection: sqlite3.Connection, passage: dict[str, Any]) -> int:
    rows = connection.execute(
        SERMON_SQL, (passage["normalized_name"], passage["chapter"])
    ).fetchall()
    return len(rows)


BENCHMARKS: tuple[tuple[str, str, Operation, str], ...] = (
    (
        "bible_chapter_fetch_and_decode",
        BIBLE_CHAPTER_SQL,
        bible_chapter_operation,
        "bible_chapter",
    ),
    (
        "cross_references_by_chapter",
        CROSS_REFERENCE_SQL,
        cross_reference_operation,
        "cross_references",
    ),
    (
        "cross_reference_notes_by_chapter",
        CROSS_REFERENCE_NOTE_SQL,
        cross_reference_note_operation,
        "cross_reference_notes",
    ),
    (
        "commentaries_fetch_and_decode",
        COMMENTARY_SQL,
        commentary_operation,
        "commentary_sources",
    ),
    (
        "sermons_by_chapter",
        SERMON_SQL,
        sermon_operation,
        "sermon_reference_rows",
    ),
)


def benchmark_params(name: str, passage: dict[str, Any]) -> tuple[Any, ...]:
    if name == "bible_chapter_fetch_and_decode":
        return (passage["book_id"], passage["chapter"])
    if name in {"cross_references_by_chapter", "cross_reference_notes_by_chapter"}:
        return (passage["book_id"], passage["chapter"])
    if name == "commentaries_fetch_and_decode":
        return (passage["chapter"], passage["normalized_name"])
    return (passage["normalized_name"], passage["chapter"])


def run_benchmark(
    connection: sqlite3.Connection,
    name: str,
    sql: str,
    operation: Operation,
    result_unit: str,
    passage: dict[str, Any],
    runs: int,
) -> dict[str, Any]:
    params = benchmark_params(name, passage)
    started = time.perf_counter()
    result_count = operation(connection, passage)
    warmup_ms = (time.perf_counter() - started) * 1000

    samples = []
    for _ in range(runs):
        started = time.perf_counter()
        operation(connection, passage)
        samples.append((time.perf_counter() - started) * 1000)

    return {
        "operation": name,
        "passage": f"{passage['book_id']} {passage['chapter']}",
        "result_unit": result_unit,
        "result_count": result_count,
        "query_plan": query_plan(connection, sql, params),
        "warmup_ms": round(warmup_ms, 3),
        "measured_runs": runs,
        **timing_summary(samples),
    }


def gzip_expanded_size(path: Path) -> int:
    size = 0
    with gzip.open(path, "rb") as source:
        while chunk := source.read(1024 * 1024):
            size += len(chunk)
    return size


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def source_inventory(fast: bool) -> dict[str, Any]:
    source_files = []
    private_file_count = 0
    private_compressed_bytes = 0

    for directory_name in DATASET_DIRECTORIES:
        directory = ROOT / directory_name
        if not directory.is_dir():
            continue
        for path in sorted(directory.iterdir(), key=lambda item: item.name.casefold()):
            if not path.is_file() or path.suffix != ".gz":
                continue
            is_private = path.name.startswith("user-")
            compressed_bytes = path.stat().st_size
            if is_private:
                private_file_count += 1
                private_compressed_bytes += compressed_bytes
                continue
            record = {
                "path": path.relative_to(ROOT).as_posix(),
                "compressed_bytes": compressed_bytes,
            }
            if not fast:
                record["expanded_bytes"] = gzip_expanded_size(path)
                record["sha256"] = sha256_file(path)
            source_files.append(record)

    return {
        "scope": "Non-user repository source inventory; inclusion is not redistribution approval",
        "includes_private_user_content": False,
        "source_files": source_files,
        "source_file_count": len(source_files),
        "source_compressed_bytes": sum(item["compressed_bytes"] for item in source_files),
        "source_expanded_bytes": (
            sum(item["expanded_bytes"] for item in source_files) if not fast else None
        ),
        "private_user_file_count": private_file_count,
        "private_user_compressed_bytes": private_compressed_bytes,
        "expanded_sizes_and_hashes_omitted": fast,
    }


def current_cache_manifest() -> str:
    files = []
    for directory_name in CACHE_MANIFEST_DIRECTORIES:
        directory = ROOT / directory_name
        if directory_name == "bibles":
            candidates = directory.glob("*_translation.json.gz")
        else:
            candidates = directory.glob("*.json.gz")
        files.extend(candidates)
    files = sorted(
        (path for path in files if path.is_file()),
        key=lambda path: str(path.relative_to(ROOT)).casefold(),
    )
    return json.dumps(
        [
            {
                "path": str(path.relative_to(ROOT)),
                "size": path.stat().st_size,
                "mtime_ns": path.stat().st_mtime_ns,
            }
            for path in files
        ],
        separators=(",", ":"),
    )


def database_snapshot(connection: sqlite3.Connection, database: Path) -> dict[str, Any]:
    existing_tables = {
        row[0]
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }
    counts = {
        table: connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        for table in DATABASE_TABLES
        if table in existing_tables
    }
    metadata = {}
    if "metadata" in existing_tables:
        metadata = dict(connection.execute("SELECT key, value FROM metadata").fetchall())

    indexes = [
        {"name": row[0], "table": row[1], "sql": row[2]}
        for row in connection.execute(
            "SELECT name, tbl_name, sql FROM sqlite_master "
            "WHERE type = 'index' AND sql IS NOT NULL ORDER BY tbl_name, name"
        )
    ]
    page_size = connection.execute("PRAGMA page_size").fetchone()[0]
    page_count = connection.execute("PRAGMA page_count").fetchone()[0]
    freelist_count = connection.execute("PRAGMA freelist_count").fetchone()[0]

    return {
        "path": os.path.relpath(database, ROOT),
        "file_bytes": database.stat().st_size,
        "sqlite_version": sqlite3.sqlite_version,
        "journal_mode": connection.execute("PRAGMA journal_mode").fetchone()[0],
        "page_size": page_size,
        "page_count": page_count,
        "freelist_count": freelist_count,
        "schema_version": metadata.get("schema_version"),
        "cache_manifest_matches_sources": (
            metadata.get("source_manifest") == current_cache_manifest()
            if "source_manifest" in metadata
            else None
        ),
        "table_counts": counts,
        "explicit_indexes": indexes,
    }


def generate_report(database: Path, runs: int, fast: bool) -> dict[str, Any]:
    database = database.resolve()
    if not database.is_file():
        raise FileNotFoundError(f"SQLite database not found: {database}")

    uri = f"{database.as_uri()}?mode=ro"
    connection = sqlite3.connect(uri, uri=True)
    try:
        connection.execute("PRAGMA query_only = ON")
        benchmarks = [
            run_benchmark(connection, name, sql, operation, unit, passage, runs)
            for passage in PASSAGES
            for name, sql, operation, unit in BENCHMARKS
        ]
        snapshot = database_snapshot(connection, database)
    finally:
        connection.close()

    return {
        "report_schema_version": REPORT_SCHEMA_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "methodology": {
            "database_access": "SQLite URI mode=ro with PRAGMA query_only=ON",
            "application_imported": False,
            "timing_scope": "Warm OS-cache, single-process local baseline; not a production SLA",
            "percentile_method": "Nearest-rank p95 over measured runs after one warmup",
            "includes_json_decompression": [
                "bible_chapter_fetch_and_decode",
                "commentaries_fetch_and_decode",
            ],
        },
        "environment": {
            "platform": platform.platform(),
            "python_version": platform.python_version(),
            "sqlite_runtime_version": sqlite3.sqlite_version,
        },
        "database": snapshot,
        "sources": source_inventory(fast),
        "benchmarks": benchmarks,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=DEFAULT_DATABASE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--runs", type=positive_int, default=5)
    parser.add_argument(
        "--fast",
        action="store_true",
        help="Skip source expansion and SHA-256 calculation; SQLite benchmarks still run.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    report = generate_report(args.database, args.runs, args.fast)
    rendered = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    if str(args.output) == "-":
        sys.stdout.write(rendered)
        return 0

    output = args.output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(rendered, encoding="utf-8")
    print(f"Wrote {output}")
    print(
        f"Database: {report['database']['file_bytes']:,} bytes; "
        f"non-user sources: {report['sources']['source_compressed_bytes']:,} compressed bytes"
    )
    slowest = max(report["benchmarks"], key=lambda item: item["p95_ms"])
    print(
        f"Slowest measured operation: {slowest['passage']} "
        f"{slowest.get('operation', 'benchmark')} p95={slowest['p95_ms']:.3f} ms"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
