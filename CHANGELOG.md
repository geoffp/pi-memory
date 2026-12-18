# Changelog

All notable changes to pi-memory are documented in this file. Versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) and the format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Pi shows entries newer than the
last-seen version to users after an update, matched against `package.json`'s `version`.

## [0.1.2] - 2026-12-17

### Fixed

- **Works alongside other extensions that replace bash**, such as pi-bg-tasks. pi-memory no
  longer registers its own bash tool, which made pi refuse to load the other extension
  (`Tool "bash" conflicts with …`). Its `tool_call` handler now wraps the command in the
  sandbox instead, so the sandbox applies to whichever bash tool runs it.

### Changed

- **Tests** run bash as pi does (the `tool_call` handlers, then pi's own bash tool), with 2 new
  tests (58 total).

## [0.1.1] - 2026-12-14

### Fixed

- **ssh and sudo work from pi's bash again.** Only commands that name Claude's folders, or start
  inside them, now run in the sandbox. On Linux the sandbox's user namespace shows root's files
  as `nobody`'s, so ssh rejected its system config there and `git push` over SSH failed.

### Changed

- **Type checking** (`tsc --noEmit`, strict, with `noUncheckedIndexedAccess`) and **Biome**
  lint/format.
- **CI** (GitHub Actions): the full check on Node 26 (from `.nvmrc`) and the Node 22.x
  engines floor; actions pinned to commit SHAs, with Dependabot for updates.
- **Tests** on `node:test`: 56 named tests, run in a fresh temporary folder (`npm test`).
- **Engines**: floor is Node 22.19 (pi's own requirement); `.nvmrc` standardises development
  on Node 26.
- **Docs**: `SECURITY.md`, `CONTRIBUTING.md`, a Help section; the development plan moved to
  `docs/PLAN.md`; package metadata (repository, bugs, homepage).

## [0.1.0] - 2026-12-13

Initial release.

- **Per-project memory for pi.** Each project gets `~/.pi/agent/memory/<slug>/` — a `MEMORY.md`
  index plus one Markdown file per memory — and a system-prompt section that tells the model
  when and how to save, tuned for small local models.
- **Claude Code's memory, read-only.** The index of Claude Code's per-project memory (or its
  `autoMemoryDirectory`) is shown to the model beside pi's own; those files can be read but not
  changed.
- **`/memory`** shows the project, both folders, how many memories each holds, and how bash is
  guarded.
- **Sandboxed bash.** Writes into the memory folders are guarded by bubblewrap on Linux and
  `sandbox-exec` on macOS, with a pattern-check fallback when no sandbox is available.
