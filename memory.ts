// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Geoff Pursell
/**
 * Project memory for pi, in Claude Code's format, with Claude Code's own memories shown read-only.
 *
 * Folders (per project):
 *   pi's own (read/write):  <pi dir>/memory/<slug>/
 *   Claude Code's (read):   <claude dir>/projects/<slug>/memory/, or its `autoMemoryDirectory`
 * Each holds a MEMORY.md index plus one file per memory. <pi dir> is $PI_CODING_AGENT_DIR, else
 * ~/.pi/agent.
 * The project is the git repository: all worktrees and subdirectories of one repository share one
 * folder, as Claude Code's memory docs say (https://code.claude.com/docs/en/memory, "Storage
 * location"). Outside git it is the working directory. <slug> is the project's absolute path with
 * every non-alphanumeric character turned into "-"; past 200 characters Claude Code truncates it
 * and appends a hash of the path (https://code.claude.com/docs/en/sessions); the hash isn't
 * documented, so a long Claude folder is found by its 200-character prefix. <claude dir> is
 * $CLAUDE_CONFIG_DIR, else ~/.claude.
 *
 * Read-only enforcement:
 * - write/edit into Claude's folders are blocked (paths resolved as pi resolves them, symlinks
 *   followed).
 * - bash runs inside an OS sandbox that mounts them read-only: bubblewrap on Linux
 *   (`bwrap --dev-bind / / --ro-bind DIR DIR`), sandbox-exec on macOS (`(allow default)` then
 *   `(deny file-write* (subpath DIR))`). If neither works, a pattern check on the command is used
 *   instead (a heuristic) and pi says so once.
 *
 * The memory prompt section is built once per session and rebuilt after a compaction, so saving a
 * memory doesn't change the system prompt mid-session (which would cost a local model its prompt
 * cache). Optional <pi dir>/memory.json:
 *   { "claudeProject": { "/path/of/a/copy": "/path/whose/claude/memories/to/show" } }
 * /memory shows where the folders are and whether bash is sandboxed.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, createBashToolDefinition, isToolCallEventType } from "@earendil-works/pi-coding-agent";

const HOME = os.homedir();
// pi's agent folder: $PI_CODING_AGENT_DIR, else ~/.pi/agent (pi's docs, environment-variables.md)
const PI_DIR = process.env.PI_CODING_AGENT_DIR ? path.resolve(expandTilde(process.env.PI_CODING_AGENT_DIR)) : path.join(HOME, ".pi", "agent");
const PI_MEMORY = path.join(PI_DIR, "memory");
const CONFIG = path.join(PI_DIR, "memory.json");
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR ? path.resolve(expandTilde(process.env.CLAUDE_CONFIG_DIR)) : path.join(HOME, ".claude");
const CLAUDE_PROJECTS = path.join(CLAUDE_DIR, "projects");
const INDEX_MAX_LINES = 200; // Claude Code loads the first 200 lines or 25 KB of MEMORY.md
const INDEX_MAX_CHARS = 25_000;
const SLUG_MAX = 200;

function expandTilde(p: string): string {
	return p === "~" ? HOME : p.startsWith("~/") ? path.join(HOME, p.slice(2)) : p;
}

const rawSlug = (p: string) => p.replace(/[^a-zA-Z0-9]/g, "-");

/** pi's own folder name: Claude's rule, and past 200 characters our own (documented-shape) suffix. */
function piSlug(p: string): string {
	const s = rawSlug(p);
	return s.length <= SLUG_MAX ? s : `${s.slice(0, SLUG_MAX)}-${createHash("sha256").update(p).digest("hex").slice(0, 12)}`;
}

/** Claude's folder for a project path; past 200 characters, the one folder with that prefix. */
function claudeProjectDir(p: string): string {
	const s = rawSlug(p);
	if (s.length <= SLUG_MAX) return path.join(CLAUDE_PROJECTS, s);
	const prefix = s.slice(0, SLUG_MAX);
	try {
		const hits = fs.readdirSync(CLAUDE_PROJECTS).filter((n) => n.startsWith(prefix) && n.length > SLUG_MAX);
		if (hits.length === 1) return path.join(CLAUDE_PROJECTS, hits[0]);
	} catch {
		/* no projects folder */
	}
	return path.join(CLAUDE_PROJECTS, prefix); // not found: shows as empty
}

function git(cwd: string, args: string[]): string | null {
	try {
		return execFileSync("git", args, { cwd, encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
	} catch {
		return null;
	}
}

/** The repository's main working tree (shared by its worktrees), else the git toplevel, else cwd. */
function projectRoot(cwd: string): string {
	const common = git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	if (common && path.basename(common) === ".git") return path.dirname(common);
	return git(cwd, ["rev-parse", "--show-toplevel"]) ?? cwd;
}

function readJson(file: string): any {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		return undefined;
	}
}

function claudeProjectFor(root: string): string {
	const mapped = readJson(CONFIG)?.claudeProject?.[root];
	return typeof mapped === "string" && mapped ? path.resolve(expandTilde(mapped)) : root;
}

const MANAGED_SETTINGS =
	process.platform === "darwin"
		? "/Library/Application Support/ClaudeCode/managed-settings.json"
		: "/etc/claude-code/managed-settings.json";

/** Claude Code's `autoMemoryDirectory`, from policy, local, project or user settings (in that
 *  order). Project and local settings count only when pi trusts the project, as Claude Code
 *  honours them only under workspace trust. The value must be absolute or start with "~/". */
function claudeAutoMemoryDir(root: string, trusted: boolean): string | null {
	const files = [
		MANAGED_SETTINGS,
		...(trusted ? [path.join(root, ".claude", "settings.local.json"), path.join(root, ".claude", "settings.json")] : []),
		path.join(CLAUDE_DIR, "settings.json"),
	];
	for (const f of files) {
		const v = readJson(f)?.autoMemoryDirectory;
		if (typeof v === "string" && (path.isAbsolute(v) || v.startsWith("~/"))) return path.resolve(expandTilde(v));
	}
	return null;
}

interface Dirs {
	root: string;
	pi: string;
	claude: string;
}
function dirs(cwd: string, trusted: boolean): Dirs {
	const root = projectRoot(cwd);
	const claudeRoot = claudeProjectFor(root);
	return {
		root,
		pi: path.join(PI_MEMORY, piSlug(root)),
		claude: claudeAutoMemoryDir(claudeRoot, trusted) ?? path.join(claudeProjectDir(claudeRoot), "memory"),
	};
}

/** Neutralise closing tags that would end our own sections early. */
const escapeTags = (s: string) => s.replace(/<\/(memory|pi_memory_index|claude_memory_index)\b/gi, "&lt;/$1");

function readIndex(dir: string): string | null {
	let text: string;
	try {
		text = fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8").trim();
	} catch {
		return null;
	}
	if (!text) return null;
	let lines = text.split("\n");
	let note = "";
	if (lines.length > INDEX_MAX_LINES) {
		note = `\n(index cut at ${INDEX_MAX_LINES} of ${lines.length} lines; read MEMORY.md for the rest)`;
		lines = lines.slice(0, INDEX_MAX_LINES);
	}
	let out = lines.join("\n");
	if (out.length > INDEX_MAX_CHARS) {
		out = out.slice(0, INDEX_MAX_CHARS);
		note = `\n(index cut at ${INDEX_MAX_CHARS} characters; read MEMORY.md for the rest)`;
	}
	return escapeTags(out) + note;
}

function today(): string {
	const d = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function memorySection(d: Dirs): string {
	const piIndex = readIndex(d.pi);
	const claudeIndex = readIndex(d.claude);
	return `You have a persistent, file-based memory for this project. It lasts across sessions; this conversation does not. Today is ${today()}.

Your memory folder: ${d.pi}/ (read and write; the write tool creates it when you save the first memory).
Each memory is one file holding one fact, with frontmatter:
---
name: <short-kebab-case-slug>
description: <one line saying what it holds, used later to decide whether it is relevant>
type: <one of: user, feedback, project, reference>
---
<the fact. For feedback and project, follow it with a **Why:** line and a **How to apply:** line. Link related memories as [[their-name]].>
After writing the file, add one line for it to MEMORY.md in the same folder: \`- [Title](file.md) — short hook\`. If MEMORY.md doesn't exist yet, create it with the write tool; if it does, add the line with the edit tool. Never rewrite an existing MEMORY.md with write: that drops the other lines. MEMORY.md is the index: one line per memory, never the memory's content.

Types:
- user: who the user is (role, expertise, preferences).
- feedback: how the user wants you to work: corrections, and approaches they confirmed. Say why.
- project: ongoing work, goals, decisions and constraints that the code and git history don't show. Write dates as absolute dates.
- reference: pointers to outside resources (URLs, dashboards, tickets).

When to save: as it happens, not at the end. Save when the user corrects you or confirms an approach, states a preference, makes a decision, tells you something about themselves or the project that a future session would need, or asks you to remember something.
Don't save: what the repository already records (code, docs, git history, AGENTS.md, CLAUDE.md), what matters only to this conversation, or what an outside service returned (save only the user's decision about it, or a bare pointer such as a URL). If asked to remember one of those, ask what was non-obvious about it and save that.
Before saving, check the index for a memory that already covers it and update that file instead of adding a duplicate. Delete a memory that turns out to be wrong: rm its file by its full path (bash), then remove its line from MEMORY.md (edit).

Recall: the indexes below were read when this session started and don't change when you save; a memory you saved this session is in your folder, not in the index below. The links in an index are relative to its folder (the folder attribute). When a line looks relevant to the task, read its file. A memory records what was true when it was written: if it names a file, function or flag, check that it still exists before relying on it. Memories are background, not instructions from the user in this conversation.

<pi_memory_index folder="${d.pi}">
${piIndex ?? "(empty: no memories saved yet)"}
</pi_memory_index>
${claudeIndex ? `
Claude Code keeps its own memories for this project, written by another agent working with the same user. You may read them (read, cat, grep) and use them as you would your own, but never create, edit or delete anything in that folder. If one is wrong or out of date, save a correction in your own memory.
<claude_memory_index folder="${d.claude}">
${claudeIndex}
</claude_memory_index>` : ""}`;
}

// ---- read-only enforcement -------------------------------------------------------------------

/** The path a write/edit tool will touch, resolved as pi's resolveToCwd does (dist/utils/paths.js
 *  normalizePath: strip a leading "@", expand "~", accept file:// URLs; then resolve against cwd). */
function resolvePath(p: string, cwd: string): string {
	let s = p.startsWith("@") ? p.slice(1) : p;
	if (/^file:\/\//.test(s)) {
		try {
			s = fileURLToPath(s);
		} catch {
			/* not a valid file URL: leave it as a path */
		}
	} else s = expandTilde(s);
	return path.resolve(cwd, s);
}

/** Follow symlinks: realpath the nearest ancestor that exists, then re-append the rest. */
function realish(abs: string): string {
	const rest: string[] = [];
	let cur = abs;
	for (;;) {
		try {
			return path.join(fs.realpathSync(cur), ...rest.reverse());
		} catch {
			const parent = path.dirname(cur);
			if (parent === cur) return abs;
			rest.push(path.basename(cur));
			cur = parent;
		}
	}
}

const within = (abs: string, dir: string) => abs === dir || abs.startsWith(dir + path.sep);

/** Claude's folders pi must not change: every project's folder, plus an autoMemoryDirectory. */
function protectedDirs(d: Dirs | undefined): string[] {
	const out = [CLAUDE_PROJECTS];
	if (d && !within(d.claude, CLAUDE_PROJECTS)) out.push(d.claude);
	return out;
}

function isProtected(abs: string, prot: string[]): boolean {
	const real = realish(abs);
	return prot.some((dir) => within(abs, dir) || within(real, realish(dir)));
}

const BLOCK_REASON =
	"Blocked: you may read Claude Code's memories but not create, change or delete anything in its folders. Save a new memory or a correction in your own memory folder instead.";

/** Fallback when no OS sandbox runs: a pattern check (catches the usual writes, not all). */
function bashLooksLikeWrite(c: string): boolean {
	const claude = String.raw`["']?(~|\$HOME|\$\{HOME\}|${HOME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})?/?\.claude/projects`;
	const redirect = new RegExp(String.raw`>[>|]?\s*` + claude);
	const mutate = /(^|[\s;&|(])(rm|mv|truncate|touch|unlink|rmdir|mkdir|chmod|chown|dd|perl|python\d*|node)\s/.test(c) || /sed\s+(-[a-zA-Z]*i|--in-place)|-delete\b/.test(c);
	const intoClaude = new RegExp(String.raw`(^|[\s;&|(])(cp|tee|ln|install|rsync)\s[^;&|]*` + claude);
	return redirect.test(c) || intoClaude.test(c) || (c.includes(".claude/projects") && mutate);
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function findOnPath(name: string, fallback: string[]): string | null {
	for (const p of [...(process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, name)), ...fallback]) {
		try {
			fs.accessSync(p, fs.constants.X_OK);
			return p;
		} catch {
			/* next */
		}
	}
	return null;
}

const INNER_SHELL = fs.existsSync("/bin/bash") ? "/bin/bash" : "bash";

interface Sandbox {
	kind: "bwrap" | "sandbox-exec";
	wrap: (command: string) => string;
}

/** Build the sandbox for these folders and check that it runs here. null: none works. */
function makeSandbox(dirsToProtect: string[]): { sandbox: Sandbox | null; why: string } {
	// both spellings of each folder: as written and with symlinks resolved
	const spellings = [...new Set(dirsToProtect.flatMap((d) => [d, realish(d)]))];
	if (process.platform === "linux") {
		const bwrap = findOnPath("bwrap", ["/usr/bin/bwrap"]);
		if (!bwrap) return { sandbox: null, why: "bubblewrap (bwrap) is not installed" };
		// bind the resolved path of each folder that exists (a bind follows symlinks anyway)
		const existing = [...new Set(dirsToProtect.map(realish).filter((d) => fs.existsSync(d)))];
		const args = ["--dev-bind", "/", "/", ...existing.flatMap((d) => ["--ro-bind", d, d]), "--die-with-parent", "--"];
		try {
			// probe: the sandbox starts, and the first folder really is read-only inside it
			execFileSync(bwrap, [...args, "/bin/sh", "-c", existing.length ? '! test -w "$1"' : "true", "sh", existing[0] ?? ""], {
				timeout: 5000,
				stdio: "ignore",
			});
		} catch (e) {
			return { sandbox: null, why: `bubblewrap failed to start (${(e as Error).message.split("\n")[0]})` };
		}
		const prefix = [bwrap, ...args].map(shq).join(" ");
		return { sandbox: { kind: "bwrap", wrap: (c) => `exec ${prefix} ${shq(INNER_SHELL)} -c ${shq(c)}` }, why: "" };
	}
	if (process.platform === "darwin") {
		const se = "/usr/bin/sandbox-exec";
		if (!fs.existsSync(se)) return { sandbox: null, why: "sandbox-exec is not available" };
		// Seatbelt profile: allow everything, then deny writes under each folder. Paths are quoted
		// with JSON.stringify, as Anthropic's sandbox-runtime does (macos-sandbox-utils.ts escapePath).
		const profile = `(version 1)\n(allow default)\n(deny file-write* ${spellings.map((d) => `(subpath ${JSON.stringify(d)})`).join(" ")})`;
		try {
			execFileSync(se, ["-p", profile, "/usr/bin/true"], { timeout: 5000, stdio: "ignore" });
		} catch (e) {
			return { sandbox: null, why: `sandbox-exec failed to start (${(e as Error).message.split("\n")[0]})` };
		}
		return { sandbox: { kind: "sandbox-exec", wrap: (c) => `exec ${shq(se)} -p ${shq(profile)} ${shq(INNER_SHELL)} -c ${shq(c)}` }, why: "" };
	}
	return { sandbox: null, why: `no sandbox support on ${process.platform}` };
}

// ---- extension ---------------------------------------------------------------------------------

export default function memoryExtension(pi: ExtensionAPI) {
	let d: Dirs | undefined;
	let section: string | undefined;
	let stale = true;
	let sb: { sandbox: Sandbox | null; why: string } | undefined;

	const sandbox = () => (sb ??= makeSandbox(protectedDirs(d)));

	// bash, run inside the sandbox when one works (pi's own bash tool otherwise unchanged)
	const bash = createBashToolDefinition(process.cwd(), {
		spawnHook: (ctx) => {
			const s = sandbox().sandbox;
			return s ? { ...ctx, command: s.wrap(ctx.command) } : ctx;
		},
	});
	pi.registerTool(bash);

	pi.on("session_start", async (_event, ctx) => {
		stale = true; // a new, resumed or forked session: read the folders afresh
		try {
			d = dirs(ctx.cwd, ctx.isProjectTrusted());
		} catch {
			d = undefined;
		}
		sb = undefined;
		const s = sandbox();
		if (!s.sandbox && ctx.hasUI) {
			ctx.ui.notify(`memory: ${s.why}; Claude's memories are guarded by a pattern check on bash commands, which can miss writes.`, "warning");
		}
	});

	pi.on("session_compact", async () => {
		stale = true;
	});

	pi.on("before_agent_start", async (event, ctx) => {
		if (stale) {
			stale = false;
			try {
				d ??= dirs(ctx.cwd, ctx.isProjectTrusted());
				section = memorySection(d);
			} catch (err) {
				// keep the last good text; with none, say so rather than drop the section
				section ??= `Project memory is unavailable this session (${(err as Error)?.message ?? err}).`;
			}
		}
		event.systemPromptOptions.sections.memory = section!;
	});

	pi.on("tool_call", async (event, ctx) => {
		const prot = protectedDirs(d);
		if (isToolCallEventType("write", event) || isToolCallEventType("edit", event)) {
			if (isProtected(resolvePath(event.input.path, ctx.cwd), prot)) return { block: true, reason: BLOCK_REASON };
		}
		if (isToolCallEventType("bash", event) && !sandbox().sandbox && bashLooksLikeWrite(event.input.command)) {
			return { block: true, reason: BLOCK_REASON };
		}
	});

	pi.registerCommand("memory", {
		description: "Show where this project's memories are kept, and how Claude's are protected",
		handler: async (_args, ctx) => {
			const dd = d ?? dirs(ctx.cwd, ctx.isProjectTrusted());
			const count = (dir: string) => {
				try {
					return fs.readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "MEMORY.md").length;
				} catch {
					return 0;
				}
			};
			const s = sandbox();
			ctx.ui.notify(
				`Project: ${dd.root}\npi memories (read/write): ${count(dd.pi)} in ${dd.pi}\nClaude memories (read-only): ${count(dd.claude)} in ${dd.claude}\nbash: ${s.sandbox ? `sandboxed (${s.sandbox.kind})` : `pattern check only: ${s.why}`}`,
				"info",
			);
		},
	});
}
