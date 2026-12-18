# pi-memory

[![CI](https://github.com/geoffp/pi-memory/actions/workflows/ci.yml/badge.svg)](https://github.com/geoffp/pi-memory/actions/workflows/ci.yml)

A [pi](https://pi.dev) extension that gives pi's model a per-project file memory, compatible with the format Claude Code uses for its auto memory. If you also use Claude Code, its memories for the same project are shown to pi read-only.

## What it does

- **pi's memory.** Each project gets `~/.pi/agent/memory/<slug>/`: a `MEMORY.md` index (one line per memory) plus one Markdown file per memory, with `name`, `description`, `type` (user, feedback, project, reference) and `modified` in its frontmatter. The model saves memories itself, with pi's write tool for the memory file and one bash command to append its line to the index.
- **Claude Code's memory, read-only.** The index of `~/.claude/projects/<slug>/memory/MEMORY.md` (or Claude Code's `autoMemoryDirectory`) goes into the prompt beside pi's own. The model may read those files but can't change them (see "Read-only enforcement").
- **The prompt section.** Every run's system prompt carries a `memory` section: when to save and when not to, a step-by-step recipe for saving, how to use recalled memories, today's date, and both indexes (each cut at 200 lines or 25 KB, as Claude Code does). The section is built once per session and rebuilt after a compaction. Saving a memory therefore doesn't change the system prompt mid-session, which would make a local model (llama-server and the like) re-process the whole conversation.
- **`/memory`** shows the project, both folders, how many memories each holds, and how bash is guarded.

### The prompt

The memory instructions are **tuned for small local models**, such as a mixture-of-experts model with a few billion active parameters, running quantized. They should work just as well with any larger model.

- **Saving is a fixed recipe.**
  1. List the folder, to catch duplicates and name clashes.
  2. Write the memory file.
  3. Append its line to `MEMORY.md` with one quoted-heredoc command and `wc -l`.
  4. Tell the user.

  A save counts only when the count prints, and `MEMORY.md` is never rewritten whole.
- **When to save is a closed list** of things the user says ("remember…", "from now on…", a correction, a decision, their role, where outside information lives). Then "no trigger, no save", plus explicit cases not to save.
- **Claude Code's folder** gets its own section, titled READ-ONLY.

The text was written clean-room from Claude Code's public [memory documentation](https://code.claude.com/docs/en/memory) and this extension's own mechanics, not from Claude Code's built-in instructions. It was then revised for small models. At session start the extension adds a missing final newline to pi's own `MEMORY.md`, so the append in the recipe can't join two entries.

### Which project

Following Claude Code's memory docs ([Storage location](https://code.claude.com/docs/en/memory)):

- **The project is the git repository.** All worktrees and subdirectories of a repository share one folder; worktrees map to the main working tree. Outside git, the project is the working directory.
- **`<slug>` is the project's absolute path** with every non-alphanumeric character replaced by `-`. Past 200 characters Claude Code truncates the name and appends a hash ([sessions](https://code.claude.com/docs/en/sessions)). The hash isn't documented, so a long Claude folder is found by its 200-character prefix; pi's own folder uses its own hash.
- **Settings it honours:**
  - `$CLAUDE_CONFIG_DIR` replaces `~/.claude`.
  - Claude Code's `autoMemoryDirectory` setting is read from policy, local, project and user settings, in that order. Project and local settings count only when pi trusts the project, as Claude Code honours them only under workspace trust.
  - `$PI_CODING_AGENT_DIR` replaces `~/.pi/agent`.
- **To show another path's Claude memories** (for example for a copy of a repository), map it in `~/.pi/agent/memory.json`:
  ```json
  { "claudeProject": { "/path/of/the/copy": "/path/of/the/original" } }
  ```

## Read-only enforcement

- **write and edit** into `~/.claude/projects/` (or the `autoMemoryDirectory`) are blocked. Paths are resolved the way pi resolves them (`@` prefix, `~`, `file://` URLs, relative paths), and symlinks are followed.
- **bash** commands that may touch those folders run inside an OS sandbox that makes them read-only. Every other part of the system is as usual, reads of the memories included.
  - **Which commands.** A command is sandboxed when it names Claude's folder (`.claude`, `$CLAUDE_CONFIG_DIR`, the folder's path, or its path under your home folder in any spelling), or when it starts inside one of the protected folders or above one and names the next folder down. Other commands run unsandboxed. On Linux the sandbox runs in a user namespace where root's files appear to belong to `nobody`, so ssh rejects its system config and sudo can't run there; only sandboxing commands that need it keeps `git push` over SSH working. Like the fallback below, this is a heuristic: a path built at run time, or a script that writes there, can slip past it.
  - **Linux:** [bubblewrap](https://github.com/containers/bubblewrap), `bwrap --dev-bind / / --ro-bind DIR DIR --die-with-parent -- /bin/bash -c CMD`. A write fails with "Read-only file system". It costs about 2 ms a command.
  - **macOS:** `sandbox-exec` with the profile `(version 1) (allow default) (deny file-write* (subpath DIR) ...)`. Each folder is listed both as written and with symlinks resolved, and paths are quoted with `JSON.stringify`, as Anthropic's [sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime) does.
  - **At session start** the extension checks that the sandbox starts (on Linux, also that the folder really is read-only inside it).
  - **If no sandbox works**, pi warns once and falls back to a pattern check on the command. That check catches the usual ways of writing, but not all.
- **How bash is sandboxed.** The extension doesn't replace the bash tool. Its `tool_call` handler rewrites the command (pi passes the changed input on to the tool), so it works with pi's own bash or with one another extension registers, such as [pi-bg-tasks](https://www.npmjs.com/package/pi-bg-tasks).

**This guards against an agent's mistakes; it is not a security boundary.** Only Claude Code's memory folders are read-only. Everything else stays writable, including this extension's own files and `~/.pi/agent/settings.json`, so a model that edits or removes the extension can lift the guard from the next start. Don't rely on it against an agent you don't trust, or against untrusted code that the agent runs.

## Install

From git:

```bash
pi install git:github.com/geoffp/pi-memory
```

Or from a local clone, which pi loads from its path without copying (pi's `docs/packages.md`), so edits take effect on pi's next start or `/reload`:

```bash
pi install /path/to/pi-memory
```

It needs [bubblewrap](https://github.com/containers/bubblewrap) on Linux (`bwrap`; packaged as `bubblewrap` in most distributions) for the bash sandbox; without it, pi warns and uses the pattern check. Remove any older copy of this extension from `~/.pi/agent/extensions/`, or it loads twice.

## Tests

```bash
npm test            # the suites below (runs test/run.sh)
npm run typecheck   # tsc --noEmit, checked against pi's real ExtensionAPI
npm run lint        # Biome
npm run check       # typecheck + lint + test
```

The tests use pi's own package code (its real bash tool and tool-call checks) from the release the `pi` launcher runs, or `PI_PKG=/path/to/dist/index.js`. They run in a fresh temporary folder with a fake Claude folder (`CLAUDE_CONFIG_DIR`), so nothing under `~/.claude` or `~/.pi` is touched. Development and tests standardise on Node 26 (`.nvmrc`); the engines floor stays 22.19 or later (pi's own requirement). They also need git.

- **`sandbox`** (Linux, bubblewrap): 12 kinds of write are refused, plus writes from commands started inside and above the folder, and the folder is unchanged. Commands that don't name Claude's folders run outside the sandbox; commands that do run inside it. Reads, git, exit codes, quoting and timeouts (which kill the sandboxed process tree) all work. Also covered: the prompt's own save recipe, run as written (special characters kept, the count printed), the final-newline repair, worktrees, `autoMemoryDirectory` with and without trust, long paths, and escaping a closing tag in an index.
- **`fallback`** (no bubblewrap): the warning, the pattern check, and that bash still runs.
- **`macos`**: the macOS branch, with a stand-in `sandbox-exec` that logs its profile. This checks the profile text and the command quoting, not Seatbelt itself.

## Limits

- **Not run on a real Mac yet.** Seatbelt itself is untested. Check there that a denied write shows "Operation not permitted", and whether `sandbox-exec` starts when pi itself runs inside another sandbox. If it can't start, the fallback applies, and pi says so.
- **pi's `shellPath` setting and command prefix are not passed** to the sandboxed bash, which always runs `/bin/bash`.
- **Another extension's bash tool** must run the command it is given, after `tool_call` handlers change it, for the sandbox to apply. pi's own and pi-bg-tasks' do; a tool that ignores the changed input would run commands unsandboxed.
- **Long Claude folder names.** Matching Claude Code's name for a path over 200 characters relies on there being exactly one folder with that prefix.

## Help

Bugs, questions and ideas: [GitHub issues](https://github.com/geoffp/pi-memory/issues).

## Licence

Copyright (C) 2026 Geoff Pursell.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Lesser General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [COPYING.LESSER](COPYING.LESSER) and [COPYING](COPYING) (the GNU General Public License, which the LGPL builds on).
