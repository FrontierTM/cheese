# Vendored minecraft-data PC additions

`minecraft-data` 3.120.0 only ships PC data through 26.1. The upstream
[PrismarineJS/minecraft-data](https://github.com/PrismarineJS/minecraft-data)
repository also has per-version branches for newer Java releases, plus fresher
common feature/protocol-version tables.

This directory contains only the files the slim protocol pack needs:

- `data/pc/<version>/{protocol.json,version.json}` for the branch-only Java
  versions listed in `manifest.json`.
- `data/pc/common/{protocolVersions.json,features.json}` from `master` at the
  commit recorded in `manifest.json`.

The generator (`src/tools/generate-protocol-pack.ts`) combines these files with
the PC `protocol.json` / `version.json` files inside the installed
`minecraft-data` package and emits only the imports needed by the bundled
runtime. Do not import this directory directly from application code.

## Updating

1. Pick the upstream branch for each newer release.
2. Copy its `data/pc/<version>/protocol.json` and `version.json` here.
3. Refresh the two `common` files from upstream `master`.
4. Update `manifest.json` with the branches and commit SHAs.
5. Run `bun run prepare:protocols` and `bun test`.
