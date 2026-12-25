# Deprecated data

These folders hold the data sources the project used before it moved to
e-Sword modules. They are kept for reference and migration. The content
pipeline no longer discovers them.

| Folder | Previous contents |
| --- | --- |
| `bibles/` | Gzip-compressed Bible translation JSON |
| `commentaries/` | Gzip-compressed commentary JSON |
| `sermons/` | Gzip-compressed sermon archives |
| `cross-references/` | Compressed JSON cross-reference sources |
| `footnotes/` | Per-translation footnote data |
| `interlinear/` | Interlinear source data |
| `markup/` | User verse markup |

Each folder keeps its original README, which describes the old schema. The
e-Sword replacement is in [`esword/`](../esword/README.md).
