# Changelog

All notable changes to pi-memory are documented in this file. Versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) and the format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Pi shows entries newer than the
last-seen version to users after an update, matched against `package.json`'s `version`.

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